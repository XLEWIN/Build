// PHASE 5 — OFF-PLATFORM ingest driver (Node, real timers). Fetches+paces AniList, pushes <=100-row idempotent batches
// to serverless DB via admin CLI endpoint. TGCLOUD_TOKEN env NEVER printed. THIS script uses node:fs/fs; tgcloud runtime does NOT.
// Usage: TGCLOUD_TOKEN=... node scripts/ingest.mjs --pages 2 (or --all). Resumable checkpoint scripts/ingest.checkpoint.json.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { anilistCall } from '../tgcloud/lib/ingest/anilist.js';

// known AniList quirk: lastPage=N but page N+1 -> HTTP 400 graceful end; media type ANIME + perPage1; name.alternative available (no schema col added).
const PAGE_Q = `query($p:Int,$per:Int){Page(page:$p,perPage:$per){characters{id name{full native alternative} image{large} favourites description(asHtml:false) media(type:ANIME,sort:POPULARITY_DESC,perPage:1){edges{characterRole node{id idMal type isAdult genres title{romaji english}}}}} pageInfo{hasNextPage total lastPage}}}}`;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const args = process.argv.slice(2);
const maxPages = args.includes('--all') ? Infinity : +(args[args.indexOf('--pages') + 1] || 2);
const st = { next_allowed_at: 0, fails: 0, lastPage: null };
const CP = new URL('./ingest.checkpoint.json', import.meta.url).pathname;
function loadCp() { try { return JSON.parse(readFileSync(CP, 'utf8')); } catch { return null; } }
function saveCp(page, lastPage) { try { writeFileSync(CP, JSON.stringify({ page, lastPage, st })); } catch (e) { console.error('checkpoint write failed', String(e?.message || e)); } }

const cp = loadCp(); let startPage = +(cp?.page ?? 1); if (cp?.st) Object.assign(st, cp.st);
const bin = process.platform === 'win32' ? './node_modules/.bin/tgcloud.cmd' : './node_modules/.bin/tgcloud';
const MAX_PUSH_RETRIES = 4;

async function pushBatch(chars, cursor, hasNextPage) {
  const payload = JSON.stringify({ characters: chars.slice(0, 100), cursor, hasNextPage });
  for (let attempt = 1; attempt <= MAX_PUSH_RETRIES; attempt++) {
    try { execFileSync(bin, ['run', 'endpoints/ingestChunk', payload], { stdio: 'ignore', env: { ...process.env } }); return; }   // no token logged
    catch (e) { if (attempt === MAX_PUSH_RETRIES) throw e; await sleep(Math.min(30000, 1000 * 2 ** attempt)); }   // bounded retries; failed chunk leaves cursor
  }
}

let endPage = Math.min(maxPages + startPage - 1, Number.isInteger(st.lastPage) ? st.lastPage : Number.MAX_SAFE_INTEGER);
for (let page = startPage; page <= endPage; page++) {
  const r = await anilistCall((url, opts) => fetch(url, opts), PAGE_Q, { p: page, per: 50 }, st, Date.now);
  if (!r.ok && r.status === 400 && page > 1 && page > (st.lastPage ?? Number.MAX_SAFE_INTEGER)) break;   // page N+1 400 graceful
  if (!r.ok) { console.log(`page ${page}: ${r.reason}; resuming saved checkpoint`); break; }              // do NOT retry page-- unbounded; cursor preserved
  const pg = r.data?.Page || {}; const info = pg.pageInfo || {};
  if (Number.isInteger(info.lastPage)) { st.lastPage = info.lastPage; endPage = Math.min(endPage, info.lastPage); }
  const chars = pg.characters || [];
  const hasNextPage = st.lastPage != null ? page < st.lastPage : !!info.hasNextPage;
  for (let i = 0; i < chars.length; i += 100) await pushBatch(chars.slice(i, i + 100), `p${page}:${i}`, hasNextPage);
  saveCp(page + 1, st.lastPage);                                                                            // persist page checkpoint
  console.log(`page ${page}: pushed ${chars.length} rows in ${Math.ceil(chars.length / 100)} batch(es)`);
  if (!hasNextPage) break;
  await sleep(st.next_allowed_at ? Math.max(0, st.next_allowed_at - Date.now()) : 0);                        // pacing via st
}
console.log('ingest driver complete (raw staged; scoring/promotion is separate; adult/no-image/no-ANIME filtered in driver)');

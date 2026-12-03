// PHASE 5 — OFF-PLATFORM ingest driver (Node, real timers). Fetches+paces AniList, pushes <=100-row idempotent batches
// to the serverless DB via the admin CLI endpoint. TGCLOUD_TOKEN is read from env and NEVER printed.
// Usage: TGCLOUD_TOKEN=... node scripts/ingest.mjs --pages 2  (or --all)
import { execFileSync } from 'node:child_process';
import { anilistCall } from '../tgcloud/lib/ingest/anilist.js';

const PAGE_Q = `query($p:Int,$per:Int){Page(page:$p,perPage:$per){characters{id name{full native} image{large} favourites description(asHtml:false) media(sort:POPULARITY_DESC,perPage:5){edges{characterRole node{id idMal format averageScore popularity isAdult genres title{romaji english}}}}} pageInfo{hasNextPage total}}}}`;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const args = process.argv.slice(2);
const maxPages = args.includes('--all') ? Infinity : +(args[args.indexOf('--pages') + 1] || 2);
const st = { next_allowed_at: 0, fails: 0 };

function pushBatch(chars, cursor, hasNextPage) {
  const bin = './node_modules/.bin/tgcloud';
  const payload = JSON.stringify({ characters: chars.slice(0, 100), cursor, hasNextPage });
  execFileSync(bin, ['run', 'endpoints/ingestChunk', payload], { stdio: 'ignore', env: { ...process.env } });   // no token logged
}

for (let page = 1; page <= maxPages; page++) {
  const r = await anilistCall((url, opts) => fetch(url, opts), PAGE_Q, { p: page, per: 50 }, st, Date.now);
  if (!r.ok) { console.log(`page ${page}: ${r.reason}; waiting ${r.wait_ms ?? 0}ms`); await sleep(r.wait_ms ?? 1000); page--; continue; }
  const pg = r.data?.Page || {};
  const chars = pg.characters || [];
  for (let i = 0; i < chars.length; i += 100) pushBatch(chars.slice(i, i + 100), `p${page}:${i}`, !!pg.pageInfo?.hasNextPage);
  console.log(`page ${page}: pushed ${chars.length} rows in ${Math.ceil(chars.length / 100)} batch(es)`);
  if (!pg.pageInfo?.hasNextPage) break;
}
console.log('ingest driver complete (raw staged; scoring/promotion is a separate phase)');

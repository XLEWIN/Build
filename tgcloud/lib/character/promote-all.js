// promoteAll hardened: idempotent, bounded per invocation, resumable offset, no silent catches. NO schema change. /build untouched.
// After promoted rows, unify via EXISTING publishPool (no new versioning; pool_version + pool_meta.active_version atomic). 
import { sql } from 'sdk/db';
import { evaluateCharacter } from './evaluate.js';
import { tableExists } from '../core/db.js';
import { publishPool } from '../pool/publish.js';
import { isPoolEligible } from '../pool/eligibility.js';

async function upsertPlayable(db, c) {
  await db.run(sql`INSERT OR REPLACE INTO playable_characters(
    id,name,name_norm,anime,series,form,image_url,telegram_file_id,rarity,strength,speed,abilities,iq,durability,total,average,best_stat,flaw_stat,
    anilist_id,jikan_mal_id,kitsu_id,source_quality,original_rarity_label,evaluation_status,evaluation_version,nsfw_source,frozen,source_character_id,loaded_at,ruleset_version)
    VALUES (${c.id},${c.name},${c.name.toLowerCase()},${c.anime ?? null},${c.series ?? null},${c.form ?? null},${c.image_url ?? null},${c.telegram_file_id ?? null},${c.rarity},
    ${c.stats.strength},${c.stats.speed},${c.stats.abilities},${c.stats.iq},${c.stats.durability},${c.total},${c.average},${c.best_stat ?? null},${c.flaw_stat ?? null},
    ${c.anilist_id ?? null},${c.jikan_mal_id ?? null},${c.kitsu_id ?? null},${JSON.stringify(c.source_quality ?? {})},${c.original_rarity_label ?? null},
    'seed',${c.evaluation_version ?? 'ruleset-v1.0'},0,1,${c.id},${Date.now()},${c.evaluation_version ?? 'ruleset-v1.0'})`);
}

async function setCp(db, key, val) { try { await db.run(sql`INSERT OR REPLACE INTO preload_checkpoint(key,value) VALUES (${key},${String(val)})`); } catch (e) { console.error('checkpoint write failed', String(e?.message || e)); } }
async function getCp(db, key) { try { return +((await db.get(sql`SELECT value FROM preload_checkpoint WHERE key=${key}`))?.value ?? 0); } catch (e) { console.error('checkpoint read failed', String(e?.message || e)); return 0; } }

async function sources(db, includeRaw) { const out = []; if (await tableExists(db, 'characters')) out.push('characters'); if (includeRaw && await tableExists(db, 'character_raw')) out.push('character_raw'); return out; }

export async function promoteSourceChunk(db, table, opts = {}) {
  const chunkSize = Math.max(1, Math.min(1000, +(opts.chunkSize ?? 200)));
  const cpKey = 'promoteAll_' + table; const offset = await getCp(db, cpKey);
  let total = 0; try { total = Number((await db.get(sql`SELECT COUNT(*) c FROM ${sql.raw(table)} WHERE COALESCE(nsfw_source,0)=0`))?.c ?? 0); } catch (e) { console.error('count failed', String(e?.message || e)); }
  const rows = await db.all(sql`SELECT * FROM ${sql.raw(table)} WHERE COALESCE(nsfw_source,0)=0 ORDER BY 1 LIMIT ${chunkSize} OFFSET ${offset}`);   // ORDER BY stable resume
  let promoted = 0, rejected = 0; const rejectedReasons = {}; const promotedRows = [];
  for (const row of rows) {
    const { ok, character, rejected_reason } = evaluateCharacter(row, opts);
    const c = character ? { ...character, ...character.stats, evaluation_status: 'seed', frozen: 1, nsfw_source: 0 } : null;
    if (ok && c && !Number(row.nsfw_source) && isPoolEligible(c)) {
      try { await upsertPlayable(db, c); promoted++; promotedRows.push({ ...c, pool_version: null }); }
      catch (e) { rejected++; rejectedReasons.write = (rejectedReasons.write || 0) + 1; console.error('upsertPlayable failed', c.id, String(e?.message || e)); }
    } else { rejected++; const r = rejected_reason || (c && !isPoolEligible(c) ? 'ineligible' : 'invalid'); rejectedReasons[r] = (rejectedReasons[r] || 0) + 1; }
  }
  const newOffset = offset + rows.length; await setCp(db, cpKey, newOffset);
  const done = rows.length < chunkSize || newOffset >= total;
  return { ok: true, table, offset, read: rows.length, promoted, rejected, rejectedReasons, nextOffset: newOffset, total, done, promotedRows };
}

// full chunked rebuild; bounded per invocation; re-invoke to continue. NO maxChunks=100000.
export async function promoteAll(db, opts = {}) {
  const chunkSize = opts.chunkSize ?? 200; const maxChunks = Math.max(1, Math.min(50, +(opts.maxChunks ?? 1))); const includeRaw = opts.includeRaw ?? true;   // sane bounded per invocation
  if (!(await tableExists(db, 'playable_characters'))) return { ok: false, reason: 'no_playable_table' };
  const srcs = Array.isArray(opts.tables) ? opts.tables : await sources(db, includeRaw);
  if (opts.rebuild !== false) { try { await db.run(sql`DELETE FROM playable_characters`); } catch (e) { console.error('rebuild clear failed', String(e?.message || e)); } for (const t of srcs) await setCp(db, 'promoteAll_' + t, 0); }
  let totalPromoted = 0, totalRejected = 0, chunks = 0; const perSource = {}; let promoted = [];
  for (const table of srcs) {
    let done = false;
    while (!done && chunks < maxChunks) { const r = await promoteSourceChunk(db, table, { ...opts, chunkSize }); totalPromoted += r.promoted; totalRejected += r.rejected; chunks++; done = r.done; promoted = promoted.concat(r.promotedRows); perSource[table] = { done }; }
    if (chunks >= maxChunks) { perSource[table] = { ...(perSource[table] || {}), done: false, bounded: true }; break; }
  }
  await setCp(db, 'promoteAll_status', chunks >= maxChunks ? 'bounded' : 'complete');
  const result = { ok: true, chunks, totalPromoted, totalRejected, sources: srcs, perSource, done: chunks < maxChunks };
  // existing publishPool path (same as poolSeed/poolPublish): only if requested + full eligible pool. Fail honest; no fabrication. 
  if (opts.publish && promoted.length) {
    // publish FULL current active table set, not only this chunk, through existing validatePool+publishPool. 
    const version = opts.version || ('promote-' + (Date.now() >>> 0));
    let allRows = [];
    try { allRows = await db.all(sql`SELECT * FROM playable_characters WHERE evaluation_status='seed' AND COALESCE(nsfw_source,0)=0 AND frozen=1`); } catch (e) { console.error('read promoted failed', String(e?.message || e)); }
    const rows = (allRows.length ? allRows : promoted).map(r => ({ ...r, pool_version: null, evaluation_status: 'seed', frozen: 1, nsfw_source: 0 }));
    result.publish = await publishPool(db, { version, rows });
  }
  return result;
}

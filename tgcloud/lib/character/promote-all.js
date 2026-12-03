// PRIORITY 2: promote EVERY reachable (non-adult) character -> `playable_characters`. CHUNKED + resumable + idempotent + no timer/bg/full-amount + no external API + no fs. No multi-statement tx.
// Sources: canonical scored `characters` + raw reachable `character_raw`. Uses transparent `evaluateCharacter`. NOT official/canon/LLM; provisional + needs_human_review; nsfw excluded; image best-effort + text fallback; not claiming invented canon.
import { sql } from 'sdk/db';
import { evaluateCharacter } from './evaluate.js';
import { tableExists } from '../core/db.js';

async function upsertPlayable(db, c) {
  await db.run(sql`INSERT OR REPLACE INTO playable_characters(
    id,name,name_norm,anime,series,form,image_url,telegram_file_id,rarity,strength,speed,abilities,iq,durability,total,average,best_stat,flaw_stat,
    anilist_id,jikan_mal_id,kitsu_id,source_quality,original_rarity_label,evaluation_status,evaluation_version,nsfw_source,frozen,source_character_id,loaded_at,ruleset_version)
    VALUES (${c.id},${c.name},${c.name.toLowerCase()},${c.anime ?? null},${c.series ?? null},${c.form ?? null},${c.image_url ?? null},${c.telegram_file_id ?? null},${c.rarity},
    ${c.stats.strength},${c.stats.speed},${c.stats.abilities},${c.stats.iq},${c.stats.durability},${c.total},${c.average},${c.best_stat ?? null},${c.flaw_stat ?? null},
    ${c.anilist_id ?? null},${c.jikan_mal_id ?? null},${c.kitsu_id ?? null},${JSON.stringify(c.source_quality ?? {})},${c.original_rarity_label ?? null},
    ${c.evaluation_status ?? 'provisional'},${c.evaluation_version ?? 'ruleset-v1.0'},0,1,${c.id},${Date.now()},${c.evaluation_version ?? 'ruleset-v1.0'})`);
}

async function setCp(db, key, val) { await db.run(sql`INSERT OR REPLACE INTO preload_checkpoint(key,value) VALUES (${key},${String(val)})`).catch(() => {}); }
async function getCp(db, key) { return +((await db.get(sql`SELECT value FROM preload_checkpoint WHERE key=${key}`).catch(() => null))?.value ?? 0); }

async function sources(db, includeRaw) {
  const out = [];
  if (await tableExists(db, 'characters')) out.push('characters');
  if (includeRaw && await tableExists(db, 'character_raw')) out.push('character_raw');
  return out;
}

// one chunk of ONE source; `cpKey = promoteAll_<table>`
export async function promoteSourceChunk(db, table, opts = {}) {
  const chunkSize = Math.max(1, Math.min(1000, +(opts.chunkSize ?? 200)));
  const cpKey = 'promoteAll_' + table;
  const offset = +((await db.get(sql`SELECT value FROM preload_checkpoint WHERE key=${cpKey}`).catch(() => null))?.value ?? 0);
  const total = Number((await db.get(sql`SELECT COUNT(*) c FROM ${sql.raw(table)} WHERE COALESCE(nsfw_source,0)=0`))?.c ?? 0);
  const rows = await db.all(sql`SELECT * FROM ${sql.raw(table)} WHERE COALESCE(nsfw_source,0)=0 LIMIT ${chunkSize} OFFSET ${offset}`);
  let promoted = 0, rejected = 0; const rejectedReasons = {};
  for (const row of rows) {
    const { ok, character, rejected_reason } = evaluateCharacter(row, opts);
    if (ok && character) { try { await upsertPlayable(db, character); promoted++; } catch { rejected++; rejectedReasons.write = (rejectedReasons.write || 0) + 1; } }
    else { rejected++; const r = rejected_reason || 'invalid'; rejectedReasons[r] = (rejectedReasons[r] || 0) + 1; }
  }
  const newOffset = offset + rows.length; await setCp(db, cpKey, newOffset);
  const done = rows.length < chunkSize || newOffset >= total;
  return { ok: true, table, offset, read: rows.length, promoted, rejected, rejectedReasons, nextOffset: newOffset, total, done };
}

// full chunked rebuild; `npx tgcloud run endpoints/promoteAll`. `rebuild` clears only CACHE + checkpoints. bounded `maxChunks`.
export async function promoteAll(db, opts = {}) {
  const chunkSize = opts.chunkSize ?? 200; const maxChunks = +(opts.maxChunks ?? 100000); const includeRaw = opts.includeRaw ?? true;
  if (!(await tableExists(db, 'playable_characters'))) return { ok: false, reason: 'no_playable_table' };
  const srcs = await sources(db, includeRaw);
  if (opts.rebuild !== false) { await db.run(sql`DELETE FROM playable_characters`).catch(() => {}); for (const t of srcs) await setCp(db, 'promoteAll_' + t, 0); }
  let totalPromoted = 0, totalRejected = 0, chunks = 0;
  const perSource = {};
  for (const table of srcs) {
    let done = false;
    while (!done && chunks < maxChunks) { const r = await promoteSourceChunk(db, table, { ...opts, chunkSize }); totalPromoted += r.promoted; totalRejected += r.rejected; chunks++; done = r.done; }
    perSource[table] = { promotedDone: done };
  }
  await setCp(db, 'promoteAll_status', 'complete');
  return { ok: true, chunks, totalPromoted, totalRejected, sources: srcs, perSource, done: true };
}

// PRELOAD / restart-rebuild: on bot start / restart / reboot / big update, rebuild the safe-to-play pool ONCE.
// CHUNKED (not full amount): bounded pages + durable checkpoint + idempotent upsert; no `setTimeout`, no background,
// no external API, no full scan in one invocation. Materialize `playable_characters`; match reads it read-only (+fallback).
// NOT re-scoring; rarity + stats preserved; `needs_human_review` not auto-approved; NOT official Roblox data.
import { sql } from 'sdk/db';
import { normalizeCharacter, eligible } from './model.js';

const CP = 'preload_checkpoint';
const DEFAULT_CHUNK = 200;

async function tableExists(db, name) { try { return !!(await db.get(sql`SELECT name FROM sqlite_master WHERE type='table' AND name=${name}`)); } catch { return false; } }

// one chunk step (resumable); returns progress. Call repeatedly until `done`.
export async function preloadChunk(db, opts = {}) {
  const chunkSize = Math.max(1, Math.min(1000, +(opts.chunkSize ?? DEFAULT_CHUNK)));
  const requireFrozen = opts.requireFrozen !== false;
  if (!(await tableExists(db, 'playable_characters'))) return { ok: false, reason: 'no_playable_table' };
  const srcExists = await tableExists(db, 'characters');
  if (!srcExists) return { ok: false, reason: 'no_characters_table' };

  // restart-fresh on full rebuild: clear checkpoint + table (NOT destructive DB reset; just rebuilding cache)
  if (opts.rebuild) {
    await db.run(sql`DELETE FROM playable_characters`).catch(() => {});
    await db.run(sql`INSERT OR REPLACE INTO preload_checkpoint(key,value) VALUES ('offset','0')`).catch(() => {});
  }
  const offRow = await db.get(sql`SELECT value FROM preload_checkpoint WHERE key='offset'`).catch(() => null);
  const offset = +((offRow?.value) ?? 0);

  const rows = await db.all(sql`SELECT * FROM characters WHERE COALESCE(nsfw_source,0)=0 LIMIT ${chunkSize} OFFSET ${offset}`);
  let promoted = 0, rejected = 0; const rejectedReasons = {};
  const ins = async (c) => {
    await db.run(sql`INSERT OR REPLACE INTO playable_characters(
      id,name,name_norm,anime,series,form,image_url,telegram_file_id,rarity,strength,speed,abilities,iq,durability,total,average,best_stat,flaw_stat,
      anilist_id,jikan_mal_id,kitsu_id,source_quality,original_rarity_label,evaluation_status,evaluation_version,nsfw_source,frozen,source_character_id,loaded_at,ruleset_version)
      VALUES (${c.id},${c.name},${c.name.toLowerCase()},${c.anime ?? null},${c.series ?? null},${c.form ?? null},${c.image_url ?? null},${c.telegram_file_id ?? null},${c.rarity},
      ${c.stats.strength},${c.stats.speed},${c.stats.abilities},${c.stats.iq},${c.stats.durability},${c.total},${c.average},${c.best_stat ?? null},${c.flaw_stat ?? null},
      ${c.anilist_id ?? null},${c.jikan_mal_id ?? null},${c.kitsu_id ?? null},${JSON.stringify(c.source_quality ?? {})},${c.original_rarity_label ?? null},
      ${c.evaluation_status ?? 'provisional'},${c.evaluation_version ?? 'ruleset-v1.0'},0,1,${c.id},${Date.now()},${c.evaluation_version ?? 'ruleset-v1.0'})`);
    promoted++;
  };

  for (const row of rows) {
    const c = normalizeCharacter(row);
    const ok = c && eligible(c, { requireFrozen }).ok;         // reuse validation; skip invalid; never fabricate
    if (ok) { try { await ins(c); } catch { rejected++; rejectedReasons.write = (rejectedReasons.write || 0) + 1; } }
    else { rejected++; const r = !c ? 'invalid_or_unscored' : 'not_frozen'; rejectedReasons[r] = (rejectedReasons[r] || 0) + 1; }
  }

  const newOffset = offset + rows.length;
  await db.run(sql`INSERT OR REPLACE INTO preload_checkpoint(key,value) VALUES ('offset',${String(newOffset)})`).catch(() => {});
  const done = rows.length < chunkSize;
  if (done) await db.run(sql`INSERT OR REPLACE INTO preload_checkpoint(key,value) VALUES ('status','complete')`).catch(() => {});
  return { ok: true, chunkSize, offset, read: rows.length, promoted, rejected, rejectedReasons, nextOffset: newOffset, done };
}

// full rebuild: loop chunks (local dev / startup orchestration); on serverless prefer chunked `preloadChunk` per invocation.
export async function preloadPlayableCharacters(db, opts = {}) {
  const chunkSize = opts.chunkSize ?? DEFAULT_CHUNK;
  const maxChunks = +(opts.maxChunks ?? 10000);   // bounded; honest on serverless budget; resumable
  let totalPromoted = 0, totalRejected = 0, chunks = 0, first = true, done = false, nextOffset = 0;
  while (!done) {
    const r = await preloadChunk(db, { ...opts, chunkSize, rebuild: first && opts.rebuild !== false });
    if (!r.ok) return r;
    totalPromoted += r.promoted; totalRejected += r.rejected; chunks++; first = false; done = r.done; nextOffset = r.nextOffset;
    if (chunks >= maxChunks) { done = true; break; } // safety + bounded
  }
  return { ok: true, chunks, totalPromoted, totalRejected, nextOffset, done: true };
}

export async function playableCount(db) { try { return Number((await db.get(sql`SELECT COUNT(*) c FROM playable_characters WHERE nsfw_source=0`))?.c ?? 0); } catch { return 0; } }


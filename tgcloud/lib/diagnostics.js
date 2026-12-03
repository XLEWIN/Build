// Data-readiness diagnostic. Real schema. Distinguishes raw/normalized/scored/approved/playable + exclusions + anime + checkpoints.
// No secrets; no PII; bounded; no giant payloads. Use real column names; tolerate missing tables/columns.
import { sql } from 'sdk/db';
import { scanPool } from './character/model.js';

async function safeCount(db, sqlText) { try { const r = await db.get(sqlText); return Number(r?.c ?? r?.count ?? 0); } catch { return null; } }

export async function dataReadiness(db) {
  const has = async (t) => !!(await db.get(sql`SELECT name FROM sqlite_master WHERE type='table' AND name=${t}`).catch(() => null));
  const out = { generated_at: new Date().toISOString(), tables: {}, notes: [] };
  const tables = ['characters', 'character_raw', 'anime', 'character_anime', 'raw_source_cache', 'review_queue', 'import_checkpoints',
    'build_challenges', 'build_matches', 'build_assignments', 'build_active_player', 'build_rewards', 'build_match_history'];
  for (const t of tables) out.tables[t] = (await has(t)) ? (await safeCount(db, sql`SELECT COUNT(*) c FROM ${sql.raw(t)}`)) : null;

  // character breakdown (real cols; tolerate absence)
  const c = out.tables.characters ?? 0;
  out.raw_character_records = out.tables.character_raw;                 // NOT scored
  out.normalized_character_records = out.tables.character_raw;          // raw staging normalized subset; see scan
  out.scored_character_records = c;                                     // canonical scored `characters`
  out.valid_five_stat = await safeCount(db, sql`SELECT COUNT(*) c FROM characters WHERE COALESCE(nsfw_source,0)=0 AND strength BETWEEN 0 AND 100 AND speed BETWEEN 0 AND 100 AND abilities BETWEEN 0 AND 100 AND iq BETWEEN 0 AND 100 AND durability BETWEEN 0 AND 100 AND strength IS NOT NULL AND speed IS NOT NULL AND abilities IS NOT NULL AND iq IS NOT NULL AND durability IS NOT NULL`);
  out.valid_rarity = await safeCount(db, sql`SELECT COUNT(*) c FROM characters WHERE rarity IN ('COMMON','UNCOMMON','RARE','EPIC','LEGENDARY','MYTHICAL')`);
  out.usable_image = await safeCount(db, sql`SELECT COUNT(*) c FROM characters WHERE (image_url IS NOT NULL AND image_url<>'') OR (telegram_file_id IS NOT NULL AND telegram_file_id<>'')`);
  out.nsfw_flagged = await safeCount(db, sql`SELECT COUNT(*) c FROM characters WHERE COALESCE(nsfw_source,0)=1`);
  out.approved = await safeCount(db, sql`SELECT COUNT(*) c FROM characters WHERE evaluation_status IN ('approved','frozen') OR (frozen=1 AND needs_human_review=0)`);
  out.frozen = await safeCount(db, sql`SELECT COUNT(*) c FROM characters WHERE frozen=1`);
  out.needs_human_review = await safeCount(db, sql`SELECT COUNT(*) c FROM characters WHERE needs_human_review=1`);
  out.anime_total = out.tables.anime; out.anime_non_adult = await safeCount(db, sql`SELECT COUNT(*) c FROM anime WHERE COALESCE(is_adult,0)=0`);
  out.character_anime_links = out.tables.character_anime;

  // ACTUAL playable count after every gameplay filter (same scanPool the game uses)
  try { const scan = await scanPool(db, { requireFrozen: true }); out.playable = scan.valid.length; out.rejected_count = scan.rejected.length;
    const excl = {}; for (const r of scan.rejected) excl[r.reason] = (excl[r.reason] || 0) + 1; out.rejected_reasons = excl; out.scanned = scan.scanned; }
  catch (e) { out.playable = null; out.rejected_reasons = { error: 'scan_failed' }; }

  // import checkpoints + latest successful batch
  if (await has('import_checkpoints')) { out.checkpoints = await db.all(sql`SELECT * FROM import_checkpoints ORDER BY updated_at DESC LIMIT 25`).catch(() => []); }
  else { out.checkpoints = []; out.notes.push('no import_checkpoints table; importer uses raw_source_cache'); }
  out.raw_source_cache_count = out.tables.raw_source_cache;
  out.notes.push('raw != scored; scored != approved; playable = scanned after ALL filters; provisional bot-owned != official Roblox data; no secrets/PII');
  return out;
}

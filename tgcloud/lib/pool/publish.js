// PHASE 6 — versioned, validated, zero-downtime pool publish. Matches snapshot decks; a flip cannot corrupt a live match.
import { sql } from 'sdk/db';
import { enforceQuotas, QUOTA, TIERS } from '../rarity.js';
import { validatePool, perStatStats, identicalVectorRate, MIN_POOL } from './eligibility.js';
import { STATS } from '../engine/constants.js';

export async function activeVersion(db) { try { const r = await db.get(sql`SELECT value FROM pool_meta WHERE key='active_version'`); return r?.value || 'current'; } catch { return 'current'; } }

export async function publishPool(db, opts = {}) {
  const version = opts.version || ('v' + (Date.now() >>> 0));
  const rows = opts.rows;
  const check = validatePool(rows, { minPool: opts.minPool ?? MIN_POOL });
  if (!check.ok) return { ok: false, reason: check.reason, identical_vector_rate: check.identical_vector_rate ?? null };
  // rarity on the FULL pool, then top-down quota cascade (B26 wired here)
  for (const r of rows) { if (!Number.isFinite(r.rarity_score)) r.rarity_score = 0; r.nsfw_source = r.nsfw_source ?? 0; }
  enforceQuotas(rows);
  const tier_counts = Object.fromEntries(TIERS.map(t => [t, rows.filter(r => r.rarity === t).length]));
  const N = rows.length;
  for (const t of TIERS) {
    const cap = Math.max(t === 'MYTHICAL' ? 1 : 0, Math.floor(N * QUOTA[t]));
    const allowed = Math.max(1, Math.ceil(N * 0.02));             // scaled quota tolerance; quota_mismatch remains
    if (Math.abs(tier_counts[t] - cap) > allowed) return { ok: false, reason: 'quota_mismatch', tier_counts, cap, allowed };
  }
  try {
    for (let i = 0; i < rows.length; i += 10) {                 // bounded batches; small parallelism to avoid 1-by-1 round-trip timeout (full upsert)
      const batch = rows.slice(i, i + 10);
      await Promise.all(batch.map(r => db.run(sql`INSERT OR REPLACE INTO playable_characters(
          id,name,name_norm,series,form,rarity,strength,speed,abilities,iq,durability,total,average,image_url,telegram_file_id,
          anilist_id,jikan_mal_id,kitsu_id,source_quality,original_rarity_label,evaluation_status,evaluation_version,
          nsfw_source,frozen,source_character_id,loaded_at,ruleset_version,pool_version,playable)
          VALUES (${r.id},${r.name},${String(r.name).toLowerCase()},${r.series ?? null},${r.form ?? null},${r.rarity},
          ${r.strength},${r.speed},${r.abilities},${r.iq},${r.durability},${STATS.reduce((s, k) => s + r[k], 0)},${STATS.reduce((s, k) => s + r[k], 0) / 5},
          ${r.image_url ?? null},${r.telegram_file_id ?? null},${r.anilist_id ?? null},${r.jikan_mal_id ?? null},${r.kitsu_id ?? null},
          ${JSON.stringify(r.source_quality ?? {})},${r.original_rarity_label ?? null},${r.evaluation_status},${r.evaluation_version ?? 'ruleset-v1.0'},
          ${r.nsfw_source ?? 0},1,${r.id},${Date.now()},${r.ruleset_version ?? 'ruleset-v1.0'},${version},1)`)));
    }
    await db.run(sql`INSERT OR REPLACE INTO pool_meta(key,value) VALUES ('active_version',${version})`);   // ONE atomic flip
  } catch (e) { return { ok: false, reason: 'db_error', error: String(e?.message || e) }; }
  return { ok: true, version, published: rows.length, tier_counts, per_stat: perStatStats(rows), identical_vector_rate: identicalVectorRate(rows) };
}

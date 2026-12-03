// PHASE 6 — G4 pool report: tier counts vs quota, per-stat mean/sigma, identical-vector rate, MIN_POOL gate, placeholder detection.
import { sql } from 'sdk/db';
import { QUOTA, TIERS } from '../rarity.js';
import { MIN_POOL, perStatStats, identicalVectorRate, isPoolEligible } from './eligibility.js';
import { activeVersion } from './publish.js';

export async function poolReport(db) {
  const version = await activeVersion(db);
  const rows = await db.all(sql`SELECT * FROM playable_characters WHERE COALESCE(pool_version,'current')=${version} AND playable=1 AND COALESCE(nsfw_source,0)=0`);
  const eligible = rows.filter(isPoolEligible);
  const tier_counts = Object.fromEntries(TIERS.map(t => [t, eligible.filter(r => r.rarity === t).length]));
  const quota = Object.fromEntries(TIERS.map(t => [t, Math.max(t === 'MYTHICAL' ? 1 : 0, Math.floor(eligible.length * QUOTA[t]))]));
  const ivr = identicalVectorRate(eligible);
  return {
    ok: true, version, total: eligible.length, scanned: rows.length,
    min_pool: MIN_POOL, min_pool_ok: eligible.length >= MIN_POOL,
    tier_counts, quota, per_stat: perStatStats(eligible), identical_vector_rate: ivr,
    placeholder_pool: eligible.length > 0 && ivr > 0.02,
    statuses: eligible.reduce((o, r) => { o[r.evaluation_status] = (o[r.evaluation_status] || 0) + 1; return o; }, {}),
    note: 'raw/normalized/provisional are NOT playable; seed = bot-owned versioned estimates, not official Roblox data, review pending',
  };
}

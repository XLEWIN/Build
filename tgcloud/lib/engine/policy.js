// PHASE 3 — cache the DP policy per active pool version in `pool_meta`; compute lazily; no per-match recomputation.
import { sql } from 'sdk/db';
import { buildPolicy, poolVectorsFromRows, TAU } from './ai.js';
import { activePoolVersion } from '../character/deal.js';

export async function policyContext(db, difficulty = 'balanced', maxPasses = 2) {
  const version = await activePoolVersion(db);
  const key = `ai_policy:${version}:${difficulty}:${maxPasses}`;
  try {
    const hit = await db.get(sql`SELECT value FROM pool_meta WHERE key=${key}`);
    if (hit?.value) {
      const o = JSON.parse(hit.value);
      const V = o.V.map(a => Float64Array.from(a));
      return { V, tau: o.tau, version, cached: true };
    }
  } catch {}
  const rows = await db.all(sql`SELECT strength,speed,abilities,iq,durability FROM playable_characters WHERE nsfw_source=0 AND frozen=1 AND COALESCE(pool_version,'current')=${version}`);
  const vecs = poolVectorsFromRows(rows);
  const V = buildPolicy(vecs.length ? vecs : [[50, 50, 50, 50, 50]], maxPasses);
  const tau = TAU[difficulty] ?? TAU.balanced;
  try { await db.run(sql`INSERT OR REPLACE INTO pool_meta(key,value) VALUES (${key},${JSON.stringify({ V: Array.from(V, a => Array.from(a)), tau, n: vecs.length })})`); } catch {}
  return { V, tau, version, cached: false, n: vecs.length };
}

// PHASE 3 — pre-rolled per-player hidden decks, CSPRNG seed, uniform offset over the ACTIVE versioned pool.
// No external API at match time; decks never sent to clients or AI; passes only advance deckPos.
import { sql } from 'sdk/db';
import { snapshotCard } from '../engine/state.js';
import { STATS } from '../engine/constants.js';

export function seedSource() {
  try { if (typeof crypto !== 'undefined' && crypto.getRandomValues) return 'csprng'; } catch {}
  return 'prng-fallback';
}
export function randomSeed() {
  try { if (typeof crypto !== 'undefined' && crypto.getRandomValues) return crypto.getRandomValues(new Uint32Array(1))[0] >>> 0; } catch {}
  return Math.floor(Math.random() * 4294967296) >>> 0;
}
function rnd(state) { let x = state.seed >>> 0; x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; state.seed = x >>> 0; return state.seed / 4294967296; }
const valid = (row) => STATS.every(k => Number.isInteger(row[k]) && row[k] >= 0 && row[k] <= 100);

export async function activePoolVersion(db) {
  try { const r = await db.get(sql`SELECT value FROM pool_meta WHERE key='active_version'`); return r?.value || 'current'; } catch { return 'current'; }
}

export async function dealDeck(db, n, state, seen = new Set(), version = null) {
  const v = version ?? await activePoolVersion(db);
  // B06: only evaluated/reviewed/approved/seed rows are playable. raw/normalized/provisional NEVER enter a match.
  const safe = `nsfw_source=0 AND frozen=1 AND evaluation_status IN ('evaluated','reviewed','approved','seed') AND COALESCE(pool_version,'current')='${v}'`;
  const count = Number((await db.get(sql`SELECT COUNT(*) c FROM playable_characters WHERE ${sql.raw(safe)}`))?.c ?? 0);
  const out = [], used = new Set(seen);
  for (let tries = 0; tries < n * 4 && out.length < n && count; tries++) {
    const off = Math.floor(rnd(state) * count) % count;
    const row = (await db.all(sql`SELECT * FROM playable_characters WHERE ${sql.raw(safe)} LIMIT 1 OFFSET ${off}`))[0];
    if (!row || !valid(row)) continue;
    const key = String(row.name || '').toLowerCase();
    if (used.has(String(row.id)) || used.has(key)) continue;
    used.add(String(row.id)); used.add(key); out.push(snapshotCard(row));
  }
  return out;
}

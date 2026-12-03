// PHASE 2 — pre-roll per-player hidden decks from the live playable pool. No external API at match time.
// Uniform offset selection over the safe pool; dedupe by id/name; bounded (<=MAX_DECK*4 reads).
import { sql } from 'sdk/db';
import { snapshotCard } from '../engine/state.js';
import { STATS } from '../engine/constants.js';

function rnd(state) { let x = state.seed >>> 0; x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; state.seed = x >>> 0; return state.seed / 4294967296; }
const valid = (row) => STATS.every(k => Number.isInteger(row[k]) && row[k] >= 0 && row[k] <= 100);

export async function dealDeck(db, n, state, seen = new Set()) {
  const count = Number((await db.get(sql`SELECT COUNT(*) c FROM playable_characters WHERE nsfw_source=0 AND frozen=1`))?.c ?? 0);
  const out = [], used = new Set(seen);
  for (let tries = 0; tries < n * 4 && out.length < n && count; tries++) {
    const off = Math.floor(rnd(state) * count) % count;
    const row = (await db.all(sql`SELECT * FROM playable_characters WHERE nsfw_source=0 AND frozen=1 LIMIT 1 OFFSET ${off}`))[0];
    if (!row || !valid(row)) continue;
    const key = String(row.name || '').toLowerCase();
    if (used.has(String(row.id)) || used.has(key)) continue;
    used.add(String(row.id)); used.add(key); out.push(snapshotCard(row));
  }
  return out;
}

export function randomSeed() {
  try { if (typeof crypto !== 'undefined' && crypto.getRandomValues) return crypto.getRandomValues(new Uint32Array(1))[0] >>> 0; } catch {}
  return Math.floor(Math.random() * 4294967296) >>> 0;   // Phase 3: assert CSPRNG in probe
}

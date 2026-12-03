// PHASE 6 — admin-only seed publish. Seeds embedded as JS module (no fs in isolate); versioned; NOT official data.
import { db } from 'sdk';
import { requireAdmin } from '../lib/auth.js';
import { publishPool } from '../lib/pool/publish.js';
import { SEEDS } from '../lib/pool/seeds-generated.js';

export default async function (input = {}, ctx = {}) {
  if (!requireAdmin(ctx).ok) return { ok: false, reason: 'not_admin' };
  const rows = SEEDS.rows.map(r => ({ ...r, strength: r.stats.strength, speed: r.stats.speed, abilities: r.stats.abilities, iq: r.stats.iq, durability: r.stats.durability }));
  try { return await publishPool(db, { version: input.version || 'seed-v1', rows }); }
  catch (e) { return { ok: false, reason: 'error', error: String(e?.message || e) }; }
}

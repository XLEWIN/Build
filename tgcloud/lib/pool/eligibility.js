// PHASE 6 — ONE eligibility gate. B06 FIX: no placeholder/provisional/raw promotion; only evaluated/reviewed/approved/seed.
import { STATS } from '../engine/constants.js';

export const MIN_POOL = 60;
export const ALLOWED_STATUS = new Set(['evaluated', 'reviewed', 'approved', 'seed']);

export function isPoolEligible(r) {
  if (!r || !r.id || !r.name) return false;
  if (!ALLOWED_STATUS.has(r.evaluation_status)) return false;
  if (Number(r.nsfw_source ?? 0)) return false;
  if (!STATS.every(k => Number.isInteger(r[k]) && r[k] >= 0 && r[k] <= 100)) return false;
  if (r.frozen != null && Number(r.frozen) !== 1) return false;
  return true;
}

export function vectorKey(r) { return STATS.map(k => r[k]).join(':'); }
export function identicalVectorRate(rows) {
  if (!rows?.length) return 1;
  const counts = new Map(); let mx = 0;
  for (const r of rows) { const k = vectorKey(r); const n = (counts.get(k) || 0) + 1; counts.set(k, n); if (n > mx) mx = n; }
  return mx / rows.length;
}
export function perStatStats(rows) {
  const out = {};
  for (const k of STATS) {
    const v = rows.map(r => Number(r[k] ?? 0)); const n = v.length || 1;
    const mean = v.reduce((a, b) => a + b, 0) / n;
    const sigma = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / n);
    out[k] = { mean: +mean.toFixed(2), sigma: +sigma.toFixed(2) };
  }
  return out;
}

export function validatePool(rows, opts = {}) {
  const minPool = opts.minPool ?? MIN_POOL;
  if (!Array.isArray(rows) || rows.length < minPool) return { ok: false, reason: 'min_pool', count: rows?.length ?? 0, minPool };
  const ids = new Set();
  for (const r of rows) { if (!isPoolEligible(r)) return { ok: false, reason: 'ineligible', id: r?.id ?? null, status: r?.evaluation_status ?? null }; if (ids.has(r.id)) return { ok: false, reason: 'duplicate_id', id: r.id }; ids.add(r.id); }
  const ivr = identicalVectorRate(rows);
  if (ivr > 0.02) return { ok: false, reason: 'placeholder_vectors', identical_vector_rate: ivr };
  return { ok: true, count: rows.length, identical_vector_rate: ivr, per_stat: perStatStats(rows) };
}

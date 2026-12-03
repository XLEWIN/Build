// PHASE 3 — exact optimal-stopping AI (no external LLM; no hidden info; no hidden bonus; no sleeping).
// V[mask][p] = expected total of still-open slots (mask) before a fresh card, with p passes left.
// option value: assign k => card[k] + V[mask ^ bit_k][p];  pass => V[mask][p-1].  softmax(value/tau); tau=0 => argmax.
// Pure. Difficulty: easy tau=20, balanced tau=8, hard tau=4, optimal tau=0 (recalibrate with scripts/calibrate-ai.mjs).
import { STATS } from './constants.js';

export const TAU = { easy: 20, balanced: 8, hard: 2, optimal: 0 };   // calibrated: recalibrate with scripts/calibrate-ai.mjs on the real pool
const K = STATS.length;
const idx = (stat) => STATS.indexOf(stat);

export function poolVectorsFromRows(rows) {
  return rows.map(r => STATS.map(k => Number(r[k] ?? 0))).filter(v => v.length === K && v.every(n => Number.isFinite(n)));
}

export function buildPolicy(poolVectors, maxPasses = 2) {
  const N = poolVectors.length || 1;
  const V = Array.from({ length: 1 << K }, () => new Float64Array(maxPasses + 1));
  for (let mask = 1; mask < (1 << K); mask++) {
    for (let p = 0; p <= maxPasses; p++) {
      let tot = 0;
      for (const r of poolVectors) {
        let best = -Infinity;
        for (let k = 0; k < K; k++) if (mask & (1 << k)) best = Math.max(best, r[k] + V[mask & ~(1 << k)][p]);
        if (p > 0) best = Math.max(best, V[mask][p - 1]);
        tot += best;
      }
      V[mask][p] = tot / N;
    }
  }
  return V;
}

export function aiChoose({ V, card, openSlots, passes = 0, tau = TAU.balanced, rng = Math.random }) {
  const slots = openSlots.filter(k => STATS.includes(k)); if (!slots.length) return null;
  let mask = 0; for (const k of slots) mask |= (1 << idx(k));
  const values = [];
  if (passes > 0) values.push({ action: 'PASS', stat: null, value: V[mask]?.[passes - 1] ?? -Infinity });
  for (const k of slots) {
    const v = Number(card?.stats?.[k]); if (!Number.isFinite(v)) continue;
    values.push({ action: 'LOCK', stat: k, value: v + (V[mask & ~(1 << idx(k))]?.[passes] ?? 0) });
  }
  const draw = rng();   // always consume one draw so simulations with different tau stay aligned
  const finite = values.filter(o => Number.isFinite(o.value)); if (!finite.length) return { action: 'LOCK', stat: slots[0] };
  if (tau <= 0) return finite.reduce((a, b) => b.value > a.value ? b : a);
  const mx = Math.max(...finite.map(o => o.value));
  const w = finite.map(o => Math.exp((o.value - mx) / tau)); const sum = w.reduce((a, b) => a + b, 0);
  let r = draw * sum;
  for (let i = 0; i < finite.length; i++) { r -= w[i]; if (r <= 0) return finite[i]; }
  return finite[finite.length - 1];
}

// head-to-head simulation (pure; deterministic seed). Returns A's win rate 0..1.
export function simulateHeadToHead(V, pool, tauA, tauB, games = 1000, rng = Math.random) {
  let wins = 0, played = 0;
  for (let g = 0; g < games; g++) {
    const decks = [sample(pool, 6, rng), sample(pool, 6, rng)];
    const build = [{}, {}]; let active = 0;
    for (let step = 0; step < 10; step++) {
      const card = decks[active].shift(); if (!card) break;
      const cs = Object.fromEntries(STATS.map((k, i) => [k, card[i]]));
      const open = STATS.filter(k => !build[active][k]); if (!open.length) break;
      const d = aiChoose({ V, card: { stats: cs }, openSlots: open, passes: 0,
        tau: active === 0 ? tauA : tauB, rng });
      if (!d) break;
      if (d.action === 'LOCK' && !build[active][d.stat]) build[active][d.stat] = cs[d.stat];
      active = 1 - active;
    }
    if (STATS.some(k => !build[0][k]) || STATS.some(k => !build[1][k])) continue;
    const t0 = STATS.reduce((s, k) => s + build[0][k], 0), t1 = STATS.reduce((s, k) => s + build[1][k], 0);
    if (t0 > t1) wins++; played++;
  }
  return played ? wins / played : 0;
}
function sample(pool, n, rng) { const a = pool.slice(); const out = []; for (let i = 0; i < n && a.length; i++) out.push(a.splice(Math.floor(rng() * a.length), 1)[0]); return out; }

// PHASE 3 — calibrate the softmax difficulty dial (tau) against the DP-optimal policy. Run with Node locally.
// Replace the synthetic pool with real playable vectors from `playable_characters` when Phase 6 publishes one.
import { writeFileSync } from 'node:fs';
import { buildPolicy, simulateHeadToHead, TAU } from '../tgcloud/lib/engine/ai.js';

const rng = (seed) => { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; };
const pool = Array.from({ length: 120 }, (_, i) => [30 + (i * 7) % 70, 40 + (i * 11) % 60, 20 + (i * 13) % 80, 25 + (i * 17) % 70, 35 + (i * 19) % 65]);
const V = buildPolicy(pool, 2);
const games = 5000;
const out = { measured_at: new Date().toISOString(), pool: 'SYNTHETIC (replace with real playable vectors)', games, tau: {}, note: 'win rate vs tau=0 optimal; recalibrate when Phase 6 publishes the real pool' };
for (const [name, tau] of Object.entries(TAU)) out.tau[name] = { tau, win_rate_vs_optimal: +simulateHeadToHead(V, pool, tau, 0, games, rng(7)).toFixed(4) };
writeFileSync(new URL('../docs/ai-calibration.json', import.meta.url), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));

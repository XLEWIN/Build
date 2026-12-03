// PHASE 2 minimal PURE integer judge. PHASE 3 extends with property tests; NO LLM at match time. Ever.
// Total = Σ five ints 0-100 (range 0..500); higher wins; exact tie -> DRAW; `reverse` -> lowest wins. NO random tie-break.
import { STATS, JUDGE_VERSION } from './constants.js';

const INT = (v) => Number.isInteger(v) && v >= 0 && v <= 100;

export function judge(build1, build2, opts = {}) {
  const base = { judge_version: JUDGE_VERSION, scoring: opts.scoring || 'total', reverse: !!opts.reverse, tiebreak: opts.tiebreak || 'draw' };
  const validate = (b) => b && STATS.every(k => INT(b[k]?.value));
  if (!validate(build1) || !validate(build2)) return { ...base, outcome: 'NO_CONTEST', winner: null, draw: false, reason: 'invalid_build', p1_total: null, p2_total: null, per_stat: [] };

  const per_stat = STATS.map(k => {
    const a = build1[k], b = build2[k];
    return { stat: k, p1_value: a.value, p2_value: b.value,
      p1_character_id: a.card?.id ?? null, p1_character_name: a.card?.name ?? null,
      p2_character_id: b.card?.id ?? null, p2_character_name: b.card?.name ?? null,
      category_winner: a.value === b.value ? null : (a.value > b.value ? 1 : 2) };
  });
  const p1_total = STATS.reduce((s, k) => s + build1[k].value, 0);
  const p2_total = STATS.reduce((s, k) => s + build2[k].value, 0);
  let winner = null, outcome = 'DRAW';
  let x1 = p1_total, x2 = p2_total;
  if (base.reverse) { x1 = -x1; x2 = -x2; }
  if (x1 > x2) { winner = 1; outcome = 'WIN'; } else if (x2 > x1) { winner = 2; outcome = 'WIN'; }

  // tiebreak: 'category_wins' is a documented tie policy; still NO randomness; default DRAW
  if (winner === null && base.tiebreak === 'category_wins') {
    const w1 = per_stat.filter(s => s.category_winner === 1).length;
    const w2 = per_stat.filter(s => s.category_winner === 2).length;
    if (w1 > w2) { winner = 1; outcome = 'WIN'; } else if (w2 > w1) { winner = 2; outcome = 'WIN'; }
  }
  return { ...base, winner, outcome, draw: winner === null && outcome === 'DRAW',
    p1_total, p2_total, p1_average: p1_total / 5, p2_average: p2_total / 5,   // display only; no float rounding (Phase 3)
    category_wins: { p1: per_stat.filter(s => s.category_winner === 1).length, p2: per_stat.filter(s => s.category_winner === 2).length, ties: per_stat.filter(s => s.category_winner === null).length },
    per_stat, note: 'winner from aggregate integer total, not #category wins; exact tie -> DRAW (no random tie-break); original-game tie rules unverified' };
}

export const resignResult = (loserIndex) => ({ ...judge({}, {}, {}) /* unused */, outcome: 'RESIGNED', winner: loserIndex === 0 ? 2 : 1, draw: false, reason: 'resign', p1_total: null, p2_total: null, per_stat: [] });

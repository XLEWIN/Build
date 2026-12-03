// BuildAnimeBot /build — ONE authoritative scoring engine (pure). No handler scoring duplication.
// Fallback per spec (no pre-existing scoring in this repo; original Roblox publishes no tie rules):
//   Total = Strength+Speed+Abilities+IQ+Durability ; Average = Total/5 ; higher wins ; exact stable tie -> DRAW ; no random tie-break.
// mode 'reverse' => lowest wins ; 'team' aggregation hook. Scoring mode from match `scoring`.
export const STATS = ['strength', 'speed', 'abilities', 'iq', 'durability'];
export const DEFAULT_SCORING_MODE = 'total';

function assignmentsMap(assignments, playerId) {
  const m = {};
  for (const a of assignments) if (a.player_id === playerId) m[a.stat_key] = Number(a.assigned_value);
  return m;
}

export function calculateBuildMatchResult(assignments, p1Id, p2Id, opts = {}) {
  const mode = opts.scoringMode || DEFAULT_SCORING_MODE;
  const weights = opts.weights || {};
  const precision = opts.stablePrecision ?? 6;
  const w = (k) => Number(weights[k] ?? 1);
  const a1 = assignmentsMap(assignments, p1Id);
  const a2 = assignmentsMap(assignments, p2Id);
  const rnd = (x) => Math.round((Number(x) + Number.EPSILON) * 10 ** precision) / 10 ** precision;

  const perStat = [];
  let p1Cat = 0, p2Cat = 0, ties = 0;
  for (const k of STATS) {
    const v1 = Number(a1[k] ?? 0), v2 = Number(a2[k] ?? 0);
    const c1 = assignments.find(a => a.player_id === p1Id && a.stat_key === k) || {};
    const c2 = assignments.find(a => a.player_id === p2Id && a.stat_key === k) || {};
    let cat = null;
    if (v1 > v2) { cat = p1Id; p1Cat++; } else if (v2 > v1) { cat = p2Id; p2Cat++; } else { ties++; }
    perStat.push({ stat: k, p1_value: v1, p2_value: v2, p1_character_id: c1.character_id ?? null, p1_character_name: c1.character_name ?? null,
      p2_character_id: c2.character_id ?? null, p2_character_name: c2.character_name ?? null, category_winner: cat, tie: v1 === v2 });
  }

  const total = (m) => STATS.reduce((s, k) => s + w(k) * (m[k] ?? 0), 0);
  const t1 = total(a1), t2 = total(a2);
  let s1 = rnd(t1), s2 = rnd(t2);
  const reverse = mode === 'reverse';

  let winner = null, outcome = 'DRAW';
  if (opts.resignedWinner !== undefined && opts.resignedWinner !== null) { winner = opts.resignedWinner; outcome = 'RESIGNED'; }
  else { let x1 = s1, x2 = s2; if (reverse) { x1 = -x1; x2 = -x2; } if (x1 > x2) { winner = p1Id; outcome = 'WIN'; } else if (x2 > x1) { winner = p2Id; outcome = 'WIN'; } }

  return {
    scoring_mode: mode, weights, per_stat: perStat,
    p1_total: s1, p2_total: s2, p1_average: rnd(t1 / 5), p2_average: rnd(t2 / 5),
    p1_raw_total: STATS.reduce((s, k) => s + (a1[k] ?? 0), 0), p2_raw_total: STATS.reduce((s, k) => s + (a2[k] ?? 0), 0),
    category_wins: { p1: p1Cat, p2: p2Cat, ties }, winner, outcome, draw: winner === null && outcome === 'DRAW',
    note: 'winner from aggregate score, not #category wins; exact stable tie -> DRAW; no random tie-break; original tie rules unverified',
  };
}

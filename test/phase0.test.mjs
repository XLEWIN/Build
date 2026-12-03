// Phase-0 failing tests (reproduce before fixing). Pure modules (no sdk) run plain `node --test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enforceQuotas, QUOTA } from '../tgcloud/lib/rarity.js';
import { evaluateCharacter } from '../tgcloud/lib/character/evaluate.js';
import { calculateBuildMatchResult, STATS } from '../tgcloud/lib/match/scoring.js';

const A = (pid, k, v) => ({ player_id: pid, stat_key: k, assigned_value: v, character_id: 'c', character_name: 'C' });

// ---- B26: quota cascade (top-down; demotions must cascade) ----
test('B26: enforceQuotas caps tiers (target 350/300/200/100/40/10 on 1000)', () => {
  // construct 1000 rows currently heavily over-weighted in high tiers
  const rows = [];
  for (let i = 0; i < 1000; i++) {
    rows.push({ nsfw_source: 0, rarity_score: i, rarity: 'MYTHICAL' }); // all in top tier initially
  }
  const out = enforceQuotas(rows);
  const count = (t) => out.filter(r => r.rarity === t).length;
  // after fix: exactly quota; currently NOT (B26)
  assert.equal(count('COMMON'), 350); assert.equal(count('UNCOMMON'), 300); assert.equal(count('RARE'), 200);
  assert.equal(count('EPIC'), 100); assert.equal(count('LEGENDARY'), 40); assert.equal(count('MYTHICAL'), 10);
});

// ---- B06: no placeholder promotion ----
test('B06: raw-only record is NOT safe-to-play / not auto-approved', () => {
  const { ok, character } = evaluateCharacter({ id: 1, name: 'Obscure X' });
  // honest: my pipeline makes it provisional; the GATE must not mark it 'approved' or official;
  // currently evaluateCharacter returns ok + conservative + provisional. Assert NOT official + flagged; NOT claim stats canon.
  assert.equal(character.not_official, true);
  assert.equal(character.needs_human_review, 1);
  // NOT a placeholder default-filled AND claimed-playable: evaluation_status must not be 'approved'
  assert.notEqual(character.evaluation_status, 'approved');
  // (Phase-6 target: such records stay 'normalized', not in playable pool — see future pool gate)
});

// ---- deterministic scoring sanity (must stay green; guard against regressions) ----
test('scoring: total=sum; avg; higher wins; exact tie DRAW; no random tie', () => {
  const r = calculateBuildMatchResult([...STATS.map(k => A(1, k, 80)), ...STATS.map(k => A(2, k, 70))], 1, 2, {});
  assert.equal(r.p1_total, 400); assert.equal(r.winner, 1);
  const d = calculateBuildMatchResult([...STATS.map(k => A(1, k, 80)), ...STATS.map(k => A(2, k, 80))], 1, 2, {});
  assert.equal(d.draw, true); assert.equal(d.winner, null);
  // documented original examples
  const e1 = calculateBuildMatchResult([88, 34, 88, 87, 20].map((v, i) => A(1, STATS[i], v)).concat([...STATS.map(k => A(2, k, 0))]), 1, 2, {});
  assert.equal(e1.p1_average, 63.4);
  const e2 = calculateBuildMatchResult([93, 92, 70, 68, 59].map((v, i) => A(1, STATS[i], v)).concat([...STATS.map(k => A(2, k, 0))]), 1, 2, {});
  assert.equal(e2.p1_total, 382);
});

// PHASE 2 — PURE reducer + lazy deadline resolution. No sdk, no I/O, no Date.now (now is passed in).
import { STATS, TERMINAL, AUTLOCK_LEAD, WARN1, WARN2, MAX_RESOLVE_STEPS } from './constants.js';
import { judge } from './judge.js';
import { aiChoose } from './ai.js';
import { nextRand, openSlots, isComplete, bothComplete, nextEligible, deal, outbox } from './state.js';

const reject = (reason) => ({ reject: reason });
const idxOf = (s, actor) => s.players.findIndex(p => p.id === actor);

function finalize(s, now) {
  if (s.result) return;                                    // write-once result
  const [a, b] = s.players;
  const result = judge(a.build, b.build, { scoring: s.scoring, reverse: s.scoring === 'reverse' });
  s.result = result; s.judge_version = result.judge_version;
  s.status = result.outcome === 'NO_CONTEST' ? 'NO_CONTEST' : 'COMPLETED';
  s.completedAt = now; outbox(s, 'result', { result });
}

function advance(s, now) {
  if (bothComplete(s)) { finalize(s, now); return; }
  const nxt = nextEligible(s, s.turn.active);
  if (nxt == null) { finalize(s, now); return; }
  if (!deal(s, nxt, now)) { finalize(s, now); return; }
  outbox(s, 'panel', { reason: 'turn' });
}

function commit(s, idx, stat, src, now) {
  const card = s.turn.card;
  if (!card) return reject('no_card');
  if (!STATS.includes(stat)) return reject('bad_stat');
  if (s.players[idx].build[stat]) return reject('already_locked');
  const value = card.stats?.[stat];
  if (!Number.isInteger(value) || value < 0 || value > 100) return reject('invalid_stat_value');   // no fabricated stats
  s.players[idx].build[stat] = { card, value, src, at: now };
  s.turn.card = null; s.turn.selected = null;
  outbox(s, 'action', { actor: s.players[idx].id, action: src, stat, card: card.id });
  advance(s, now);
  return { state: s };
}

function autoLock(s, now) {
  const idx = s.turn.active, p = s.players[idx];
  const open = openSlots(p); if (!open.length) { advance(s, now); return; }
  const stat = open.includes(s.turn.selected) ? s.turn.selected : open[Math.floor(nextRand(s) * open.length) % open.length];
  if (p.kind === 'human') { p.afk += 1; if (p.afk >= 2) { forfeit(s, idx, 'TIMEOUT_FORFEIT', now); return; } }
  commit(s, idx, stat, 'auto', now);
}

function forfeit(s, loser, status, now) {
  if (s.result) return;
  const winner = loser === 0 ? 2 : 1;
  s.result = { judge_version: 'judge-v1.0-phase2', outcome: status, winner, draw: false, reason: 'afk', per_stat: [], p1_total: null, p2_total: null };
  s.judge_version = s.result.judge_version; s.status = status; s.completedAt = now; s.turn.card = null;
  outbox(s, 'result', { result: s.result });
}

// PHASE 3 DP optimal-stopping AI. Sees only current card, own build/passes, opponent's public build. Never the deck/seed/future.
export function aiDecision(s, ctx = {}) {
  const idx = s.turn.active, p = s.players[idx], card = s.turn.card;
  const open = openSlots(p); if (!card || !open.length) return null;
  if (ctx.V) return aiChoose({ V: ctx.V, card, openSlots: open, passes: p.passes, tau: ctx.tau ?? 8, rng: () => nextRand(s) });
  // fallback (no cached policy): fresh-card expected-value greedy via a uniform mini-policy is not available; safe legal choice
  const best = open.map(k => [k, Number(card.stats[k])]).sort((a, b) => b[1] - a[1])[0][0];
  return { action: 'LOCK', stat: best };
}

export function reduce(s0, event, now, ctx = {}) {
  const s = s0;
  if (TERMINAL.has(s.status)) return reject('terminal');
  const typ = event?.type;
  if (typ === 'BLOCKED') {
    s.result = { judge_version: 'judge-v1.0-phase2', outcome: 'NO_CONTEST', winner: null, draw: false, reason: 'telegram_blocked', per_stat: [], p1_total: null, p2_total: null };
    s.status = 'NO_CONTEST'; s.completedAt = now; s.turn.card = null; s.outbox = []; return { state: s };
  }
  if (typ === 'AI_STEP') {
    const idx = s.turn.active, p = s.players[idx]; if (p.kind !== 'ai') return reject('not_ai');
    if (event.turnId !== s.turn.id) return reject('stale_turn');
    const d = event.decision || aiDecision(s, ctx);
    if (!d) return reject('no_ai_decision');
    return d.action === 'PASS' ? pass(s, idx, now) : commit(s, idx, d.stat ?? s.turn.selected, 'ai', now);
  }
  const idx = idxOf(s, event?.actor);
  if (idx < 0) return reject('not_participant');
  if (s.players[idx].kind !== 'human') return reject('not_human');
  if (typ === 'RESIGN_ASK') { s.confirmResign = idx; outbox(s, 'panel', { reason: 'resign_ask' }); return { state: s }; }
  if (typ === 'RESIGN_CANCEL') { s.confirmResign = null; outbox(s, 'panel', { reason: 'resign_cancel' }); return { state: s }; }
  if (typ === 'RESIGN') {
    if (s.confirmResign != null && s.confirmResign !== idx) return reject('not_confirming');
    forfeit(s, idx, 'RESIGNED', now); s.confirmResign = null; return { state: s };
  }   // no turn needed
  if (typ === 'CLAIM_TIMEOUT') {
    if (idx === s.turn.active) return reject('not_opponent');
    if (event.turnId && event.turnId !== s.turn.id) return reject('stale_turn');
    if (now < s.turn.deadline) return reject('not_overdue');
    forfeit(s, s.turn.active, 'TIMEOUT_FORFEIT', now); return { state: s };
  }
  if (event.turnId !== s.turn.id) return reject('stale_turn');     // old callbacks cannot mutate next turn
  if (idx !== s.turn.active) return reject('not_your_turn');
  if (typ === 'SELECT') {
    if (!STATS.includes(event.stat)) return reject('bad_stat');
    if (s.players[idx].build[event.stat]) return reject('already_locked');
    if (now >= s.turn.lockAt) return reject('frozen');
    s.turn.selected = event.stat; outbox(s, 'panel', { reason: 'select' }); return { state: s };
  }
  if (typ === 'LOCK') {
    if (now >= s.turn.lockAt) return reject('frozen');
    // B21: authoritative DB selection; callback stat must match when supplied
    if (event.stat && event.stat !== s.turn.selected) return reject('stale_selection');
    if (!s.turn.selected) return reject('no_selection');
    return commit(s, idx, s.turn.selected, 'manual', now);
  }
  if (typ === 'PASS') {
    if (now >= s.turn.lockAt) return reject('frozen');
    return pass(s, idx, now);
  }
  return reject('unknown_event');
}

function pass(s, idx, now) {
  const p = s.players[idx];
  if (p.passes <= 0) return reject('no_passes');
  p.passes -= 1;
  s.turn.card = null; s.turn.selected = null;
  outbox(s, 'action', { actor: p.id, action: 'pass' });
  if (!deal(s, idx, now)) { advance(s, now); return { state: s }; }   // SAME player retains turn (pass != advance)
  outbox(s, 'panel', { reason: 'pass' });
  return { state: s };
}

// PURE lazy time resolution: absolute deadlines; no timer; bounded; deterministic; works after restart / long gap.
export function resolveDue(s0, now, ctx = {}) {
  const s = s0;
  for (let step = 0; step < MAX_RESOLVE_STEPS; step++) {
    if (TERMINAL.has(s.status) || !s.turn?.deadline) break;
    const rem = s.turn.deadline - now;
    if (!s.warned.w10 && rem <= WARN1) { s.warned.w10 = true; outbox(s, 'warn', { seconds: 10 }); }
    if (!s.warned.w5 && rem <= WARN2) { s.warned.w5 = true; outbox(s, 'warn', { seconds: 5 }); }
    const p = s.players[s.turn.active];
    if (p.kind === 'ai' && s.turn.card && rem > AUTLOCK_LEAD) { const d = aiDecision(s, ctx); if (d?.action === 'PASS') pass(s, s.turn.active, now); else commit(s, s.turn.active, d?.stat, 'ai', now); continue; }
    if (rem > AUTLOCK_LEAD) break;
    autoLock(s, now);
  }
  return s;
}

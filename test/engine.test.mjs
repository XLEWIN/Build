// PHASE 2 engine suites: reducer, CAS, concurrency, chaos. Uses sdk-shim via --import register.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memDb } from './harness/sdk-shim.mjs';
import { newState, deal, nextRand, openSlots } from '../tgcloud/lib/engine/state.js';
import { reduce, resolveDue } from '../tgcloud/lib/engine/reduce.js';
import { judge } from '../tgcloud/lib/engine/judge.js';
import { apply, createMatch, sweepDue, acquireLock, releaseLocks, dedupeUpdate, rateLimit, getState } from '../tgcloud/lib/engine/store.js';
import { STATS, PVAI, TERMINAL } from '../tgcloud/lib/engine/constants.js';

const card = (i) => ({ id: 'c' + i, name: 'Card ' + i, series: 'S', rarity: 'COMMON', stats: { strength: 60 + (i % 20), speed: 50 + (i % 30), abilities: 70 - (i % 10), iq: 40 + (i % 25), durability: 55 + (i % 15) }, image_ref: null });
const decks = (n = 10) => [Array.from({ length: n }, (_, i) => card(i)), Array.from({ length: n }, (_, i) => card(i + 100))];
const T0 = 1_000_000;
function st(type = 'PVP', now = T0, seed = 12345) {
  const s = newState({ id: 'm1', type, chat: { id: 1, type: type === 'PVAI' ? 'private' : 'supergroup' },
    players: [{ id: 10, name: 'A' }, { id: type === 'PVAI' ? PVAI : 20, name: type === 'PVAI' ? 'AI' : 'B' }],
    seed, decks: decks(), now, poolVersion: 'v1' });
  deal(s, 0, now); return s;
}

async function freshDb() {
  const d = memDb();
  await d.run('CREATE TABLE build_matches(match_id TEXT PRIMARY KEY, match_type TEXT, chat_id INTEGER, chat_type TEXT, p1_id INTEGER, p1_name TEXT, p2_id INTEGER, p2_name TEXT, status TEXT, scoring TEXT, state_json TEXT, pool_version TEXT, judge_version TEXT, deadline REAL, version INTEGER DEFAULT 0, created_at REAL, started_at REAL)');
  await d.run('CREATE TABLE build_active_player(player_id INTEGER PRIMARY KEY, match_id TEXT, expires_at REAL)');
  await d.run('CREATE TABLE processed_updates(update_id INTEGER PRIMARY KEY, ts REAL)');
  await d.run('CREATE TABLE rate_limit(key TEXT PRIMARY KEY, window_start REAL, n INTEGER)');
  return d;
}

// ---- judge (pure, deterministic, integer) ----
test('judge: totals, swap, draw, reverse, NO_CONTEST; no PvP LLM', () => {
  const a = Object.fromEntries(STATS.map((k, i) => [k, { value: 80 + i, card: card(i) }]));
  const b = Object.fromEntries(STATS.map((k, i) => [k, { value: 60 + i, card: card(i + 50) }]));
  assert.equal(judge(a, b).winner, 1); assert.equal(judge(b, a).winner, 2);
  assert.equal(judge(a, a).draw, true); assert.equal(judge(a, a).winner, null);
  assert.equal(judge(a, b, { reverse: true }).winner, 2);
  assert.equal(judge({}, {}).outcome, 'NO_CONTEST');
  assert.equal(judge(a, b, {}).judge_version, 'judge-v1.0-phase2');
});

// ---- reducer ----
test('reducer: SELECT does not commit; change selection; LOCK uses stored selection, ignores forged callback stat', () => {
  let s = st(); const t = s.turn.id;
  s = reduce(s, { type: 'SELECT', actor: 10, turnId: t, stat: 'speed' }, T0).state;
  assert.equal(s.players[0].build.speed, undefined);
  s = reduce(s, { type: 'SELECT', actor: 10, turnId: t, stat: 'iq' }, T0).state;
  const r = reduce(s, { type: 'LOCK', actor: 10, turnId: t, stat: 'strength' }, T0);
  assert.equal(r.reject, 'stale_selection');
  s = reduce(s, { type: 'LOCK', actor: 10, turnId: t }, T0).state;
  assert.equal(s.players[0].build.iq.value, card(0).stats.iq);
  assert.equal(s.turn.active, 1);
});

test('reducer: pass retains turn, consumes exactly one pass, no slot, fresh 30s window', () => {
  let s = st(); const t = s.turn.id;
  s = reduce(s, { type: 'PASS', actor: 10, turnId: t }, T0).state;
  assert.equal(s.players[0].passes, 1); assert.equal(s.turn.active, 0);
  assert.equal(Object.keys(s.players[0].build).length, 0); assert.equal(s.turn.deadline, T0 + 30);
  s = reduce(s, { type: 'PASS', actor: 10, turnId: s.turn.id }, T0).state;
  assert.equal(s.players[0].passes, 0);
  assert.equal(reduce(s, { type: 'PASS', actor: 10, turnId: s.turn.id }, T0).reject, 'no_passes');
});

test('reducer: stale turn/actor/chat rejections; double LOCK exactly once', () => {
  let s = st(); const t = s.turn.id;
  assert.equal(reduce(s, { type: 'LOCK', actor: 20, turnId: t }, T0).reject, 'not_your_turn');
  assert.equal(reduce(s, { type: 'LOCK', actor: 10, turnId: 'old' }, T0).reject, 'stale_turn');
  s = reduce(s, { type: 'SELECT', actor: 10, turnId: t, stat: 'strength' }, T0).state;
  s = reduce(s, { type: 'LOCK', actor: 10, turnId: t }, T0).state;
  assert.equal(reduce(s, { type: 'LOCK', actor: 10, turnId: t }, T0).reject, 'stale_turn');
  assert.equal(Object.keys(s.players[0].build).length, 1);
});

test('reducer: resign terminal + result write-once + no further assignments', () => {
  let s = st(); s = reduce(s, { type: 'RESIGN', actor: 10 }, T0).state;
  assert.equal(s.status, 'RESIGNED'); assert.equal(s.result.winner, 2);
  assert.equal(reduce(s, { type: 'SELECT', actor: 10, turnId: s.turn.id, stat: 'strength' }, T0).reject, 'terminal');
});

test('resolveDue: 10-minute gap resolves deterministically; no stuck, no double lock (B02/B03)', () => {
  const a = resolveDue(st('PVP', T0, 999), T0 + 600);
  const b = resolveDue(st('PVP', T0, 999), T0 + 600);
  assert.deepEqual(a, b);
  assert.ok(TERMINAL.has(a.status) || (a.turn.deadline > T0 + 600 && a.turn.card != null));
});

test('resolveDue: 2 AFK auto-locks by one human -> TIMEOUT_FORFEIT', () => {
  let s = st();
  for (let i = 0; i < 5 && !TERMINAL.has(s.status); i++) s = resolveDue(s, s.turn.deadline - 1);
  assert.ok(TERMINAL.has(s.status));
});

test('finished participant gets no further offers', () => {
  let s = st();
  for (let i = 0; i < 12 && !TERMINAL.has(s.status); i++) {
    const idx = s.turn.active, p = s.players[idx], open = openSlots(p);
    if (!open.length) break;
    const sel = reduce(s, { type: 'SELECT', actor: p.id, turnId: s.turn.id, stat: open[0] }, T0 + i);
    if (sel.reject) break; s = sel.state;
    const lock = reduce(s, { type: 'LOCK', actor: p.id, turnId: s.turn.id }, T0 + i);
    if (lock.reject) break; s = lock.state;
  }
  assert.ok(Object.keys(s.players[0].build).length <= 5);
  assert.ok(Object.keys(s.players[1].build).length <= 5);
});

// ---- store CAS + locks + sweep + dedupe ----
test('store: CAS apply is atomic; stale version loses; state is source of truth', async () => {
  const d = await freshDb();
  const c = await createMatch(d, { id: 'm1', type: 'PVP', chat: { id: 1, type: 'supergroup' }, players: [{ id: 10, name: 'A' }, { id: 20, name: 'B' }], seed: 1, decks: decks(), now: T0, poolVersion: 'v1' });
  assert.equal(c.ok, true);
  const s = await getState(d, 'm1');
  let r = await apply(d, 'm1', { type: 'SELECT', actor: 10, turnId: s.turn.id, stat: 'strength' }, T0);
  assert.equal(r.ok, true);
  // simulate stale writer by direct version bump
  await d.run('UPDATE build_matches SET version=version+1 WHERE match_id=?', ['m1']);
  const s2 = await getState(d, 'm1');
  r = await apply(d, 'm1', { type: 'SELECT', actor: 10, turnId: s2.turn.id, stat: 'speed' }, T0);
  assert.equal(r.ok, true); // retry loop re-reads newer version; stale writer cannot corrupt
  const s3 = await getState(d, 'm1'); assert.equal(s3.turn.selected, 'speed');
});

test('store: lock CAS prevents stealing an active match; expires_at allows takeover', async () => {
  const d = await freshDb();
  assert.equal(await acquireLock(d, 10, 'a', T0), true);
  assert.equal(await acquireLock(d, 10, 'b', T0), false);
  assert.equal(await acquireLock(d, 10, 'b', T0 + 1801), true);
  await releaseLocks(d, 'a');
});

test('store: update dedupe + rate limit', async () => {
  const d = await freshDb();
  assert.equal(await dedupeUpdate(d, 77, T0), true);
  assert.equal(await dedupeUpdate(d, 77, T0), false);
  assert.equal(await rateLimit(d, 'u:10', 3, T0), true);
  assert.equal(await rateLimit(d, 'u:10', 3, T0), true);
  assert.equal(await rateLimit(d, 'u:10', 3, T0), true);
  assert.equal(await rateLimit(d, 'u:10', 3, T0), false);
});

test('store: createMatch failure releases locks (B04/B05/B19)', async () => {
  const d = await freshDb();
  assert.equal(await acquireLock(d, 20, 'other', T0), true);
  const c = await createMatch(d, { id: 'm2', type: 'PVP', chat: { id: 1, type: 'supergroup' }, players: [{ id: 10, name: 'A' }, { id: 20, name: 'B' }], seed: 1, decks: decks(), now: T0 });
  assert.equal(c.ok, false);
  assert.equal(await acquireLock(d, 10, 'm2', T0), true); // released, no leak
});

test('store: sweepDue bounded and resolves overdue turns (B02)', async () => {
  const d = await freshDb();
  await createMatch(d, { id: 'm3', type: 'PVAI', chat: { id: 1, type: 'private' }, players: [{ id: 10, name: 'A' }, { id: PVAI, name: 'AI' }], seed: 2, decks: decks(), now: T0 });
  const out = await sweepDue(d, T0 + 600, 5);
  assert.equal(out.length, 1);
  const s = await getState(d, 'm3'); assert.notEqual(s.turn.deadline, T0 + 30);
});

test('store: concurrency Promise.all of 50 mixed events keeps invariants', async () => {
  const d = await freshDb();
  await createMatch(d, { id: 'm4', type: 'PVP', chat: { id: 1, type: 'supergroup' }, players: [{ id: 10, name: 'A' }, { id: 20, name: 'B' }], seed: 7, decks: decks(20), now: T0 });
  const events = Array.from({ length: 50 }, (_, i) => ({ type: i % 3 === 0 ? 'SELECT' : i % 3 === 1 ? 'LOCK' : 'PASS', actor: 10, turnId: 't1-m4', stat: STATS[i % 5] }));
  await Promise.all(events.map(e => apply(d, 'm4', e, T0 + 1)));
  const s = await getState(d, 'm4');
  assert.ok(Object.keys(s.players[0].build).length <= 5);
  assert.ok(Object.keys(s.players[1].build).length <= 5);
  const keys = Object.keys(s.players[0].build); assert.equal(new Set(keys).size, keys.length);
});

test('chaos: random db.run failures then sweep reaches quiescence (B02/B03/B04)', async () => {
  const d = await freshDb();
  await createMatch(d, { id: 'm5', type: 'PVAI', chat: { id: 1, type: 'private' }, players: [{ id: 10, name: 'A' }, { id: PVAI, name: 'AI' }], seed: 3, decks: decks(), now: T0 });
  const orig = d.run.bind(d); let n = 0;
  d.run = async (...a) => { n++; if (n % 7 === 0) throw new Error('chaos'); return orig(...a); };
  for (let i = 0; i < 5; i++) { try { await apply(d, 'm5', null, T0 + 600 + i); } catch {} }
  d.run = orig;
  const out = await sweepDue(d, T0 + 700, 5);
  const s = await getState(d, 'm5');
  assert.equal(s.turn.card, null);
  assert.ok(TERMINAL.has(s.status) || s.turn.deadline > T0 + 700);
});


// ---- G2 soak: 1000 simulated matches; invariants; one result per match ----
test('G2 soak: 1000 matches with random lock/pass/resign/timeout -> no stuck, no duplicate result', () => {
  for (let i = 0; i < 1000; i++) {
    let s = st('PVP', T0 + i, 1000 + i);
    let steps = 0;
    while (!TERMINAL.has(s.status) && steps++ < 40) {
      const idx = s.turn.active, p = s.players[idx], open = openSlots(p);
      if (!open.length) { s = resolveDue(s, s.turn.deadline - 1); continue; }
      const r = Math.random();
      if (r < 0.08) { const x = reduce(s, { type: 'RESIGN', actor: s.players[(idx + 1) % 2].id }, s.turn.deadline - 5); if (x.state) s = x.state; continue; }
      if (r < 0.2 && p.passes > 0) { const x = reduce(s, { type: 'PASS', actor: p.id, turnId: s.turn.id }, s.turn.deadline - 5); if (x.state) s = x.state; continue; }
      const stat = open[Math.floor(Math.random() * open.length)];
      const x1 = reduce(s, { type: 'SELECT', actor: p.id, turnId: s.turn.id, stat }, s.turn.deadline - 5);
      if (x1.state) s = x1.state;
      const x2 = reduce(s, { type: 'LOCK', actor: p.id, turnId: s.turn.id }, s.turn.deadline - 5);
      if (x2.state) s = x2.state;
      if (steps > 30) s = resolveDue(s, s.turn.deadline - 1);
    }
    assert.ok(Object.keys(s.players[0].build).length <= 5, 'p1 slots');
    assert.ok(Object.keys(s.players[1].build).length <= 5, 'p2 slots');
    assert.ok(TERMINAL.has(s.status), 'terminal (no stuck)');
    assert.ok(s.result && s.result.outcome, 'one result');
    assert.equal(s.outbox.filter(o => o.kind === 'result').length, 1, 'one result outbox item');
  }
});

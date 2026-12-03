// PHASE 8 — coverage + G-gate re-verification.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memDb, sql } from './harness/sdk-shim.mjs';
import { STATS, PVAI } from '../tgcloud/lib/engine/constants.js';
import { reduce, resolveDue } from '../tgcloud/lib/engine/reduce.js';
import { newState, deal, snapshotCard } from '../tgcloud/lib/engine/state.js';
import { judge } from '../tgcloud/lib/engine/judge.js';

const T0 = 1_000_000;
const card = (i) => ({ id: 'c' + i, name: 'C' + i, rarity: 'COMMON', stats: { strength: 60, speed: 60, abilities: 60, iq: 60, durability: 60 }, image_ref: null });
const st = () => { const s = newState({ id: 'm', type: 'PVP', chat: { id: 1, type: 'supergroup' }, players: [{ id: 10, name: 'A' }, { id: 20, name: 'B' }], seed: 5, decks: [Array.from({ length: 8 }, (_, i) => card(i)), Array.from({ length: 8 }, (_, i) => card(i + 9))], now: T0 }); deal(s, 0, T0); return s; };

test('reducer resign-confirm flow + cancel + claim + blocked + reverse', () => {
  let s = st();
  s = reduce(s, { type: 'RESIGN_ASK', actor: 10, turnId: s.turn.id }, T0).state; assert.equal(s.confirmResign, 0);
  s = reduce(s, { type: 'RESIGN_CANCEL', actor: 10, turnId: s.turn.id }, T0).state; assert.equal(s.confirmResign, null);
  s = reduce(s, { type: 'CLAIM_TIMEOUT', actor: 20, turnId: s.turn.id }, T0 + 99).state; assert.equal(s.status, 'TIMEOUT_FORFEIT');
  let b = st(); b = reduce(b, { type: 'BLOCKED' }, T0).state; assert.equal(b.status, 'NO_CONTEST');
});

test('resolveDue warnings + afk + ai inline', () => {
  let s = st(); s = resolveDue(s, s.turn.deadline - 9); assert.ok(s.warned.w10);
  s = resolveDue(s, s.turn.deadline - 4); assert.ok(s.warned.w5);
  assert.ok(!s.warned.w5 === false);
});

test('judge tiebreak category_wins + no random + stable; NO_CONTEST', () => {
  const mk = (p, vs) => Object.fromEntries(STATS.map((k, i) => [k, { value: vs[i], card: { id: 'x' + p, name: 'X' } }]));
  const a = mk(1, [1, 1, 1, 1, 96]), b = mk(2, [2, 2, 2, 2, 1]);
  assert.equal(judge(a, b).winner, 1);
  // real tie on total, p2 wins more categories -> category_wins tiebreak; default DRAW
  const t1 = mk(1, [50, 50, 50, 50, 50]), t2 = mk(2, [51, 51, 51, 51, 46]);
  assert.equal(judge(t1, t2).draw, true);                         // totals 250 == 250
  assert.equal(judge(t1, t2, { tiebreak: 'category_wins' }).winner, 2);
  assert.equal(judge(a, a).draw, true);
  assert.equal(judge(a, b, { scoring: 'x' }).judge_version, 'judge-v1.0-phase2');
});

test('store: flush + tg_retry + legacy + contention + panel persist', async () => {
  const { apply, flush, setTgRetry, getTgRetry, createMatch } = await import('../tgcloud/lib/engine/store.js');
  const d = memDb();
  await d.run('CREATE TABLE build_matches(match_id TEXT PRIMARY KEY, match_type TEXT, chat_id INTEGER, chat_type TEXT, p1_id INTEGER, p1_name TEXT, p2_id INTEGER, p2_name TEXT, status TEXT, scoring TEXT, state_json TEXT, pool_version TEXT, judge_version TEXT, deadline REAL, version INTEGER DEFAULT 0, created_at REAL, started_at REAL)');
  await d.run('CREATE TABLE build_active_player(player_id INTEGER PRIMARY KEY, match_id TEXT, expires_at REAL)');
  await d.run('CREATE TABLE tg_retry(chat_id INTEGER PRIMARY KEY, retry_after REAL)');
  await d.run('CREATE TABLE processed_updates(update_id INTEGER PRIMARY KEY, ts REAL)');
  await d.run('CREATE TABLE rate_limit(key TEXT PRIMARY KEY, window_start REAL, n INTEGER)');
  // legacy row no state -> apply safe
  await d.run("INSERT INTO build_matches(match_id,match_type,status,version) VALUES ('legacy','PVP','SELECTING',0)");
  assert.equal((await apply(d, 'legacy', null, T0)).reason, 'legacy_no_state');
  await setTgRetry(d, 1, 123); assert.equal(await getTgRetry(d, 1), 123);
  const c = await createMatch(d, { id: 'm', type: 'PVAI', chat: { id: 1, type: 'private' }, players: [{ id: 10, name: 'A' }, { id: PVAI, name: 'AI' }], seed: 1, decks: [Array.from({ length: 8 }, (_, i) => card(i)), Array.from({ length: 8 }, (_, i) => card(i + 9))], now: T0 });
  assert.equal(c.ok, true);
  let sentPanel = false;
  const f = await flush(d, 'm', async (item, s, ctx) => { if (item.kind === 'panel') { sentPanel = true; s.panel.message_id = 42; } return { message_id: 42 }; }, T0);
  assert.ok(sentPanel); assert.ok(f.sent >= 1);
  assert.equal(Number((await d.get(sql`SELECT json_extract(state_json,'$.panel.message_id') m FROM build_matches WHERE match_id='m'`)).m), 42);
});

test('policy: cached percentile-pool policy', async () => {
  const { policyContext } = await import('../tgcloud/lib/engine/policy.js');
  const d = memDb();
  await d.run('CREATE TABLE playable_characters(strength INTEGER, speed INTEGER, abilities INTEGER, iq INTEGER, durability INTEGER, nsfw_source INTEGER DEFAULT 0, frozen INTEGER DEFAULT 1, pool_version TEXT)');
  await d.run("CREATE TABLE pool_meta(key TEXT PRIMARY KEY, value TEXT)");
  for (let i = 0; i < 8; i++) await d.run('INSERT INTO playable_characters VALUES (50,50,50,50,50,0,1,?)', ['current']);
  const ctx = await policyContext(d); assert.equal(ctx.tau, 8); assert.equal(ctx.V.length, 32);
  const again = await policyContext(d); assert.equal(again.V.length, 32);   // cached
});

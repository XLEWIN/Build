// Regression: "You have an active match." (already_in_match) must NOT fire when no active match exists.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memDb } from './harness/sdk-shim.mjs';
import { apply, createMatch, acquireLock } from '../tgcloud/lib/engine/store.js';
import { PVAI } from '../tgcloud/lib/engine/constants.js';

const card = (i) => ({ id: 'c' + i, name: 'C' + i, rarity: 'COMMON', stats: { strength: 60, speed: 60, abilities: 60, iq: 60, durability: 60 }, image_ref: null });
const decks = () => [Array.from({ length: 8 }, (_, i) => card(i)), Array.from({ length: 8 }, (_, i) => card(i + 100))];
const T0 = 1_000_000;
const players = [{ id: 10, name: 'A' }, { id: PVAI, name: 'AI' }];

async function freshDb() {
  const d = memDb();
  await d.run('CREATE TABLE build_matches(match_id TEXT PRIMARY KEY, match_type TEXT, chat_id INTEGER, chat_type TEXT, p1_id INTEGER, p1_name TEXT, p2_id INTEGER, p2_name TEXT, status TEXT, scoring TEXT, state_json TEXT, pool_version TEXT, judge_version TEXT, deadline REAL, version INTEGER DEFAULT 0, created_at REAL, started_at REAL)');
  await d.run('CREATE TABLE build_active_player(player_id INTEGER PRIMARY KEY, match_id TEXT, expires_at REAL)');
  return d;
}
const locks = (d) => d.all('SELECT * FROM build_active_player');
const startMatch = (d, id, now) => createMatch(d, { id, type: 'PVAI', chat: { id: 1, type: 'private' }, players, seed: 1, decks: decks(), now });

test('apply reaching TERMINAL releases build_active_player locks (no false already_in_match)', async () => {
  const d = await freshDb();
  assert.equal((await startMatch(d, 'm1', T0)).ok, true);
  const s = JSON.parse((await d.get("SELECT state_json FROM build_matches WHERE match_id='m1'")).state_json);
  const r = await apply(d, 'm1', { type: 'RESIGN', actor: 10, turnId: s.turn.id }, T0 + 5);
  assert.equal(r.ok, true); assert.equal(r.state.status, 'RESIGNED');
  assert.equal((await locks(d)).length, 0);
  const m2 = await startMatch(d, 'm2', T0 + 6);
  assert.equal(m2.ok, true, m2.reason);
  const act = await d.all("SELECT match_id,status FROM build_matches WHERE status IN ('SELECTING','LOCKING_IN')");
  assert.equal(act.length, 1); assert.equal(act[0].match_id, 'm2');
});

test('pre-existing stale lock (terminal match, unexpired) self-heals on next createMatch', async () => {
  const d = await freshDb();
  // leftover lock from old buggy code: match terminal, lock still present + future expiry
  await d.run("INSERT INTO build_matches(match_id,match_type,status,version) VALUES ('old','PVAI','COMPLETED',0)");
  await d.run("INSERT INTO build_active_player(player_id,match_id,expires_at) VALUES (10,'old'," + (T0 + 99999) + ')');
  const c = await startMatch(d, 'm1', T0);
  assert.equal(c.ok, true, c.reason);
});

test('in-flight lock for match not yet inserted still blocks (concurrency preserved)', async () => {
  const d = await freshDb();
  await d.run("INSERT INTO build_active_player(player_id,match_id,expires_at) VALUES (10,'other'," + (T0 + 99999) + ')');
  const c = await startMatch(d, 'm1', T0);
  assert.equal(c.ok, false); assert.equal(c.reason, 'already_in_match');
});

test('genuinely active match still blocks already_in_match', async () => {
  const d = await freshDb();
  assert.equal((await startMatch(d, 'm1', T0)).ok, true);
  const c = await startMatch(d, 'm2', T0 + 1);
  assert.equal(c.ok, false); assert.equal(c.reason, 'already_in_match');
  assert.equal((await locks(d)).length, 1);            // original active lock intact
});

test('apply on event that does not occur while terminal releases nothing extra; sweep-safe', async () => {
  const d = await freshDb();
  await acquireLock(d, 10, 'm1', T0);
  await d.run("INSERT INTO build_matches(match_id,match_type,status,version,deadline) VALUES ('m1','PVAI','SELECTING',0," + (T0 + 30) + ')');
  // lock exists + active match; starting a new match for same player must still be blocked
  const c = await startMatch(d, 'm2', T0 + 1);
  assert.equal(c.ok, false); assert.equal(c.reason, 'already_in_match');
});

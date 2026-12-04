// PvP testing expectation + test. PvP = two humans, group/supergroup, no bot target, no PvP LLM, MIN_POOL, atomic accept, exactly-once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memDb } from './harness/sdk-shim.mjs';
import { createPvpChallenge, acceptPvpChallenge } from '../tgcloud/lib/engine/challenge.js';
import { apply } from '../tgcloud/lib/engine/store.js';
import { judge } from '../tgcloud/lib/engine/judge.js';
import { PVAI, PASSES, STATS } from '../tgcloud/lib/engine/constants.js';

async function dbWithPool(n = 60) {
  const d = memDb();
  await d.run('CREATE TABLE build_matches(match_id TEXT PRIMARY KEY, match_type TEXT, chat_id INTEGER, chat_type TEXT, p1_id INTEGER, p1_name TEXT, p2_id INTEGER, p2_name TEXT, status TEXT, scoring TEXT, state_json TEXT, pool_version TEXT, judge_version TEXT, deadline REAL, version INTEGER DEFAULT 0, created_at REAL, started_at REAL)');
  await d.run('CREATE TABLE build_active_player(player_id INTEGER PRIMARY KEY, match_id TEXT, expires_at REAL)');
  await d.run('CREATE TABLE build_challenges(id INTEGER PRIMARY KEY AUTOINCREMENT, challenge_id TEXT NOT NULL UNIQUE, chat_id INTEGER, chat_type TEXT, challenger_id INTEGER, challenger_name TEXT, target_id INTEGER, target_name TEXT, status TEXT NOT NULL, created_at REAL, expires_at REAL, match_id TEXT, version INTEGER DEFAULT 0)');
  await d.run('CREATE TABLE rate_limit(key TEXT PRIMARY KEY, window_start REAL, n INTEGER)');
  await d.run('CREATE TABLE pool_meta(key TEXT PRIMARY KEY, value TEXT)');
  await d.run("INSERT INTO pool_meta VALUES ('active_version','seed-v1')");
  await d.run(`CREATE TABLE playable_characters(id TEXT PRIMARY KEY, name TEXT NOT NULL, name_norm TEXT, anime TEXT, series TEXT, form TEXT, image_url TEXT, telegram_file_id TEXT, rarity TEXT NOT NULL DEFAULT 'COMMON', strength INTEGER NOT NULL, speed INTEGER NOT NULL, abilities INTEGER NOT NULL, iq INTEGER NOT NULL, durability INTEGER NOT NULL, total INTEGER NOT NULL, average REAL NOT NULL, best_stat TEXT, flaw_stat TEXT, anilist_id INTEGER, jikan_mal_id INTEGER, kitsu_id TEXT, source_quality TEXT, original_rarity_label TEXT, evaluation_status TEXT DEFAULT 'provisional', evaluation_version TEXT DEFAULT 'ruleset-v1.0', nsfw_source INTEGER DEFAULT 0, frozen INTEGER DEFAULT 1, pool_version TEXT)`);
  for (let i = 0; i < n; i++) await d.run("INSERT INTO playable_characters(id,name,name_norm,rarity,strength,speed,abilities,iq,durability,total,average,nsfw_source,frozen,evaluation_status,pool_version) VALUES (?,?,?,?,?,?,?,?,?,?,?,0,1,'seed','seed-v1')", ['c' + i, 'C' + i, 'c' + i, 'COMMON', 50 + (i % 10), 50, 50, 50, 50, 250, 50]);
  return d;
}

test('PvP requires group + two humans + no bot target + MIN_POOL', async () => {
  const d = await dbWithPool(60);
  // not group
  assert.equal((await createPvpChallenge(d, { chatId: 1, chatType: 'private', challengerId: 10, challengerName: 'A', targetId: 20, targetName: 'B' })).reason, 'pvp_requires_group');
  // self
  assert.equal((await createPvpChallenge(d, { chatId: 1, chatType: 'group', challengerId: 10, challengerName: 'A', targetId: 10, targetName: 'A' })).reason, 'invalid_target');
  // bot target (PVAI)
  assert.equal((await createPvpChallenge(d, { chatId: 1, chatType: 'group', challengerId: 10, challengerName: 'A', targetId: PVAI, targetName: 'AI' })).reason, 'invalid_target');
  // MIN_POOL
  const poor = await dbWithPool(59);
  assert.equal((await createPvpChallenge(poor, { chatId: 1, chatType: 'group', challengerId: 10, challengerName: 'A', targetId: 20, targetName: 'B' })).reason, 'pool_warming');
  // ok
  const ok = await createPvpChallenge(d, { chatId: 1, chatType: 'group', challengerId: 10, challengerName: 'A', targetId: 20, targetName: 'B' });
  assert.equal(ok.ok, true); assert.equal(ok.mode, 'PVP');
});

test('PvP accept atomic exactly-once; wrong_chat/not_authorized/not_pending; match = two humans, no PvAI, PASSES=2', async () => {
  const d = await dbWithPool(60);
  const c = await createPvpChallenge(d, { chatId: 5, chatType: 'supergroup', challengerId: 10, challengerName: 'A', targetId: 20, targetName: 'B' });
  assert.equal(c.ok, true);
  // only challenged target can accept; correct chat
  assert.equal((await acceptPvpChallenge(d, c.challenge_id, 10, 5)).reason, 'not_authorized');   // challenger can't accept own
  assert.equal((await acceptPvpChallenge(d, c.challenge_id, 20, 999)).reason, 'wrong_chat');
  const r = await acceptPvpChallenge(d, c.challenge_id, 20, 5);
  assert.equal(r.ok, true); assert.equal(r.state.type, 'PVP');
  // second accept -> not_pending; exactly one match
  assert.equal((await acceptPvpChallenge(d, c.challenge_id, 20, 5)).reason, 'not_pending');
  const matches = await d.all("SELECT match_id,match_type,status FROM build_matches WHERE match_type='PVP'");
  assert.equal(matches.length, 1); assert.equal(matches[0].status, 'SELECTING');
  const s = r.state;
  assert.equal(s.players.length, 2);
  assert.ok(s.players.every(p => p.kind === 'human'));                       // no AI in PvP
  assert.ok(s.players.every(p => p.id !== PVAI));                             // no PvAI in PvP
  assert.ok(s.players.every(p => p.passes === PASSES));                       // 2 passes
  assert.equal(s.turn.active, 0); assert.equal(s.scoring, 'total');
  // both humans locked
  const locks = await d.all('SELECT player_id FROM build_active_player WHERE match_id=?', [r.match_id]);
  assert.equal(locks.length, 2);
});

test('PvP scoring pure deterministic; no PvP LLM; resign terminal frees both; no double', async () => {
  const d = await dbWithPool(60);
  const c = await createPvpChallenge(d, { chatId: 5, chatType: 'group', challengerId: 10, challengerName: 'A', targetId: 20, targetName: 'B' });
  const r = await acceptPvpChallenge(d, c.challenge_id, 20, 5); const id = r.match_id; const s = r.state;
  // no LLM/PvAI: no ai kind; judge pure
  assert.ok(s.players.every(p => p.kind === 'human'));
  const build = (vals) => Object.fromEntries(STATS.map((k, i) => [k, { value: vals[i], card: { id: 'x', name: 'X' } }]));
  const j1 = judge(build([50, 50, 50, 50, 50]), build([50, 50, 50, 50, 50]));
  const j2 = judge(build([50, 50, 50, 50, 50]), build([50, 50, 50, 50, 50]));
  assert.deepEqual(j1, j2); assert.equal(j1.draw, true);                      // exact tie DRAW, no random
  // resign terminal
  const res = await apply(d, id, { type: 'RESIGN', actor: 10, turnId: s.turn.id }, 1_000_001);
  assert.equal(res.ok, true); assert.equal(res.state.status, 'RESIGNED'); assert.equal(res.state.result.winner, 2); assert.equal(res.state.result.outcome, 'RESIGNED');
  // no further assignments; no double scoring; locks freed both
  assert.equal((await apply(d, id, { type: 'LOCK', actor: 10, turnId: s.turn.id }, 1_000_002)).ok, false);
  assert.equal((await d.all('SELECT player_id FROM build_active_player WHERE match_id=?', [id])).length, 0);
});

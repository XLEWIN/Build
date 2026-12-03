// PHASE 7 optional heartbeat (Path B) scaffolding; channel_post probe honestly unverified live.
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('heartbeat: HMAC sign/verify; reject tampered; 3 wakeups per turn; never 1-2s polling', async () => {
  const { hmac, verify, scheduleWakeups, parseHeartbeat } = await import('../tgcloud/lib/heartbeat.js');
  const secret = 'test-secret';
  const sig = await hmac(secret, 't|m|t1|lock');
  assert.equal(await verify(secret, 't|m|t1|lock', sig), true);
  assert.equal(await verify(secret, 't|m|t1|lock', sig.slice(0, -2) + '00'), false);
  assert.equal(await verify(secret, 't|m|t1|lock|x', sig), false);
  const now = 1_000_000, turnId = 't1', matchId = 'm';
  const wakes = await scheduleWakeups(secret, { matchId, turnId, deadline: now + 30, now });
  assert.equal(wakes.length, 3);
  assert.deepEqual(wakes.map(w => w.kind).sort(), ['lock', 'warn10', 'warn5']);
  assert.ok(wakes.every(w => w.at >= now + 3 && w.at <= now + 30));
  assert.ok(!wakes.some(w => w.at - now === 1 || w.at - now === 2));   // no 1-2s polling
  const p = parseHeartbeat(wakes[0].text); assert.ok(p && p.matchId === matchId && p.turnId === turnId);
});

test('channel_post handler rejects wrong chat + bad hmac; signed accepted', async () => {
  const hb = await import('../tgcloud/handlers/channel_post.js');
  const { hmac } = await import('../tgcloud/lib/heartbeat.js');
  process.env.HEARTBEAT_CHAT_ID = '123'; process.env.HEARTBEAT_SECRET = 's';
  // wrong chat -> reject
  let r = await hb.default({ chat: { id: 999, type: 'channel' }, text: 'x' }, {});
  assert.equal(r.accepted, false);
  // bad hmac -> reject
  r = await hb.default({ chat: { id: 123, type: 'channel' }, text: 't|m|t1|lock|deadbeef' }, {});
  assert.equal(r.accepted, false);
  // signed + correct chat -> would accept; but no match in shim db -> safe no-op result (no throw)
  const sig = await hmac('s', 'm|t1|lock');
  r = await hb.default({ chat: { id: 123, type: 'channel' }, text: `t|m|t1|lock|${sig}` }, {});
  assert.equal(r.accepted, true); assert.equal(r.applied, false);   // no match; safe
});

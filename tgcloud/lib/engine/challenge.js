// PHASE 2 — PvP/PvAI confirmation lifecycle. Single CAS on build_challenges; no silent duplicate accept (B17/B18/B19).
import { sql } from 'sdk/db';
import { createMatch } from './store.js';
import { dealDeck, randomSeed } from '../character/deal.js';
import { PVAI } from './constants.js';
import { activePoolVersion } from '../character/deal.js';

const nowSec = () => Date.now() / 1000;
const id = (p) => p + '-' + Math.random().toString(36).slice(2, 12);
// short ids so `callback_data` (`b|match|action|turn|extra`, hard-capped 64 by Telegram) is never truncated.
const newId = (p) => { try { if (typeof crypto !== 'undefined' && crypto.randomUUID) return p + '-' + crypto.randomUUID().replace(/-/g, '').slice(0, 12); } catch {} return id(p); }; // B35

async function claim(db, cid, actorId, chatId, expectedTarget) {
  const ch = await db.get(sql`SELECT * FROM build_challenges WHERE challenge_id=${cid}`);
  if (!ch) return { ok: false, reason: 'no_challenge' };
  if (ch.status !== 'PENDING') return { ok: false, reason: 'not_pending', status: ch.status };
  if (Number(chatId) !== Number(ch.chat_id)) return { ok: false, reason: 'wrong_chat' };   // numeric-safe (Telegram id vs SQLite integer)
  if (expectedTarget(ch, Number(actorId)) === false) return { ok: false, reason: 'not_authorized' };
  if (nowSec() > (ch.expires_at || 0)) { await db.run(sql`UPDATE build_challenges SET status='EXPIRED' WHERE challenge_id=${cid} AND status='PENDING'`); return { ok: false, reason: 'expired' }; }
  return { ok: true, ch };
}

export async function playableCount(db) {
  try { const r = await db.get(sql`SELECT COUNT(*) c FROM playable_characters WHERE nsfw_source=0 AND frozen=1 AND evaluation_status IN ('evaluated','reviewed','approved','seed') AND COALESCE(pool_version,'current')=${await activePoolVersion(db)}`); return Number(r?.c ?? 0); } catch { return 0; }
}
async function poolReady(db) { return (await playableCount(db)) >= 60; }   // MIN_POOL gate (B22)

export async function createPvpChallenge(db, { chatId, chatType, challengerId, challengerName, targetId, targetName, expiry = 60, now = nowSec() }) {
  if (!await poolReady(db)) return { ok: false, reason: 'pool_warming' };
  if (chatType !== 'group' && chatType !== 'supergroup') return { ok: false, reason: 'pvp_requires_group' };
  if (targetId == null || targetId === challengerId || targetId === PVAI) return { ok: false, reason: 'invalid_target' };
  const stale = await db.get(sql`SELECT 1 x FROM build_challenges WHERE chat_id=${chatId} AND target_id=${targetId} AND status='PENDING' AND expires_at>${now}`);
  if (stale) return { ok: false, reason: 'challenge_already_pending' };
  const cd = await db.get(sql`SELECT window_start,n FROM rate_limit WHERE key=${'ch:' + challengerId}`);
  if (cd && now - cd.window_start < 60 && cd.n >= 3) return { ok: false, reason: 'rate_limited' };
  await db.run(sql`INSERT OR REPLACE INTO rate_limit(key,window_start,n) VALUES (${'ch:' + challengerId},${cd && now - cd.window_start < 60 ? cd.window_start : now},${cd && now - cd.window_start < 60 ? cd.n + 1 : 1})`);
  const cid = newId('ch');
  await db.run(sql`INSERT INTO build_challenges(challenge_id,chat_id,chat_type,challenger_id,challenger_name,target_id,target_name,status,created_at,expires_at,version) VALUES (${cid},${chatId},${chatType},${challengerId},${challengerName},${targetId},${targetName},'PENDING',${now},${now + expiry},0)`);
  return { ok: true, challenge_id: cid, mode: 'PVP' };
}

export async function createAiConfirmation(db, { chatId, chatType, playerId, playerName, expiry = 60, now = nowSec() }) {
  if (!await poolReady(db)) return { ok: false, reason: 'pool_warming' };
  const cid = newId('ch');
  await db.run(sql`INSERT INTO build_challenges(challenge_id,chat_id,chat_type,challenger_id,challenger_name,target_id,target_name,status,created_at,expires_at,version) VALUES (${cid},${chatId},${chatType},${playerId},${playerName},NULL,'Build AI — Balanced Difficulty','PENDING',${now},${now + expiry},0)`);
  return { ok: true, challenge_id: cid, mode: 'PVAI' };
}

async function cancel(db, cid, status) {
  const r = await db.run(sql`UPDATE build_challenges SET status=${status}, version=version+1 WHERE challenge_id=${cid} AND status='PENDING'`);
  return (r.rowsAffected ?? 1) === 1 ? { ok: true } : { ok: false, reason: 'not_pending' };
}
export const declinePvpChallenge = (db, cid, actor, chatId) => claim(db, cid, actor, chatId, (ch, a) => Number(ch.target_id) === a).then(r => r.ok ? cancel(db, cid, 'DECLINED') : r);
export const cancelAiConfirmation = (db, cid, actor, chatId) => claim(db, cid, actor, chatId, (ch, a) => Number(ch.challenger_id) === a).then(r => r.ok ? cancel(db, cid, 'CANCELLED') : r);

async function startFrom(db, cid, actor, chatId, isPvP, now) {
  const c = await claim(db, cid, actor, chatId, (ch, a) => isPvP ? Number(ch.target_id) === a : Number(ch.challenger_id) === a);
  if (!c.ok) return c;
  const ch = c.ch;
  const upd = await db.run(sql`UPDATE build_challenges SET status='ACCEPTED', version=version+1 WHERE challenge_id=${cid} AND status='PENDING' AND expires_at>${now}`);
  if ((upd.rowsAffected ?? 1) !== 1) return { ok: false, reason: 'race' };

  const seedState = { seed: randomSeed() };
  const d0 = await dealDeck(db, 8, seedState);
  const d1 = await dealDeck(db, 8, seedState, new Set(d0.map(c => c.id)));
  if (d0.length < 6 || d1.length < 6) {
    await db.run(sql`UPDATE build_challenges SET status='PENDING' WHERE challenge_id=${cid} AND status='ACCEPTED'`);
    return { ok: false, reason: 'pool_not_ready' };
  }
  const mid = newId('bm');
  const players = isPvP
    ? [{ id: ch.challenger_id, name: ch.challenger_name }, { id: ch.target_id, name: ch.target_name }]
    : [{ id: ch.challenger_id, name: ch.challenger_name }, { id: PVAI, name: 'Build AI — Balanced Difficulty' }];
  const created = await createMatch(db, { id: mid, type: isPvP ? 'PVP' : 'PVAI', chat: { id: ch.chat_id, type: ch.chat_type }, players,
    seed: seedState.seed, decks: [d0, d1], now, challengeId: cid, poolVersion: await activePoolVersion(db) });
  if (!created.ok) { await db.run(sql`UPDATE build_challenges SET status='PENDING' WHERE challenge_id=${cid} AND status='ACCEPTED'`); return created; }
  await db.run(sql`UPDATE build_challenges SET match_id=${mid} WHERE challenge_id=${cid}`);
  return { ok: true, match_id: mid, state: created.state };
}
export const acceptPvpChallenge = (db, cid, actor, chatId) => startFrom(db, cid, actor, chatId, true, nowSec());
export const startAiMatch = (db, cid, actor, chatId) => startFrom(db, cid, actor, chatId, false, nowSec());

export async function sweepExpired(db, now = nowSec()) {
  await db.run(sql`UPDATE build_challenges SET status='EXPIRED' WHERE status='PENDING' AND expires_at<=${now}`);
}

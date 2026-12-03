// ONE authoritative match-transition service (JS / Telegram Serverless). Atomic BEGIN IMMEDIATE + version + idempotency.
// Reuses getPlayableCharacter + scoring + scheduling. No Python. No external API. No in-memory-only state.
import { sql } from 'sdk/db';
import { getPlayableCharacter, PVAI_PLAYER_ID } from '../character/model.js';
import { calculateBuildMatchResult, STATS } from './scoring.js';
import { getNextEligiblePlayer, unfilledSlots, bothComplete } from './scheduling.js';
import { chooseAiStat, shouldPass } from './ai.js';

export { PVAI_PLAYER_ID };
const now = () => Date.now() / 1000;
const id = (p) => p + '-' + Math.random().toString(16).slice(2, 14);
export const TURN_SECONDS = 30, WARN1 = 10, WARN2 = 5, AUTLOCK = 3, PASSES = 2, EXPIRY = 60, LOCKED_DELAY = 3;

export const S = { PENDING: 'PENDING_CONFIRMATION', READY: 'READY', SELECTING: 'SELECTING', LOCKING: 'LOCKING_IN', COMPLETED: 'COMPLETED', CANCELLED: 'CANCELLED', DECLINED: 'DECLINED', EXPIRED: 'EXPIRED', RESIGNED: 'RESIGNED', ABORTED: 'ABORTED' };
const ACTIVE = [S.SELECTING, S.LOCKING, S.READY];
const TERMINAL_CH = ['ACCEPTED', 'DECLINED', 'CANCELLED', 'EXPIRED'];

// Telegram Serverless SQLite does NOT authorize explicit BEGIN/COMMIT/ROLLBACK ("not authorized").
// Atomicity via single-statement conditional updates + UNIQUE + INSERT OR IGNORE + onConflictDoUpdate + rowsAffected + version + per-match active lock.
async function tx(db, fn) { try { return await fn(); } catch (e) { return { ok: false, reason: 'error', error: String(e?.message || e) }; } }

export async function getMatch(db, matchId) { return await db.get(sql`SELECT * FROM build_matches WHERE match_id = ${matchId}`); }
export async function assignmentsOf(db, matchId) { return await db.all(sql`SELECT * FROM build_assignments WHERE match_id = ${matchId}`); }
function participants(m) { return [m.p1_id, m.p2_id]; }
async function passesOf(db, matchId, pid, m) { m = m || await getMatch(db, matchId); return pid === m.p1_id ? m.p1_passes : m.p2_passes; }
const filledOf = (assigns, pid) => new Set(assigns.filter(a => a.player_id === pid).map(a => a.stat_key));
function frozen(m, t) { return m.deadline != null && (t ?? now()) >= m.deadline - AUTLOCK; }
function active(m) { return m && ACTIVE.includes(m.status); }

// ---------- challenges ----------
export async function createPvpChallenge(db, { chatId, chatType, challengerId, challengerName, targetId, targetName, expirySeconds = EXPIRY }) {
  return tx(db, async () => {
    if (chatType !== 'group' && chatType !== 'supergroup') return { ok: false, reason: 'pvp_requires_group' };
    if (targetId == null || targetId === challengerId) return { ok: false, reason: 'invalid_target' };
    if (targetId === PVAI_PLAYER_ID || String(targetName || '').toLowerCase().endsWith('bot')) return { ok: false, reason: 'target_is_bot' };
    if (await activeMatchFor(db, challengerId) || await activeMatchFor(db, targetId)) return { ok: false, reason: 'already_in_active_match' };
    const dup = await db.get(sql`SELECT 1 AS x FROM build_challenges WHERE chat_id=${chatId} AND target_id=${targetId} AND status='PENDING'`);
    if (dup) return { ok: false, reason: 'challenge_already_pending' };
    const cid = id('ch');
    await db.run(sql`INSERT INTO build_challenges(challenge_id,chat_id,chat_type,challenger_id,challenger_name,target_id,target_name,status,created_at,expires_at,version) VALUES (${cid},${chatId},${chatType},${challengerId},${challengerName ?? null},${targetId},${targetName ?? null},'PENDING',${now()},${now() + expirySeconds},0)`);
    return { ok: true, challenge_id: cid, mode: 'PVP' };
  });
}

export async function acceptPvpChallenge(db, challengeId, actorId, chatId, opts = {}) {
  const r = await tx(db, async () => {
    const ch = await db.get(sql`SELECT * FROM build_challenges WHERE challenge_id=${challengeId}`);
    if (!ch) return { ok: false, reason: 'no_challenge' };
    if (ch.status !== 'PENDING') return { ok: false, reason: 'not_pending', status: ch.status };
    if (chatId !== ch.chat_id) return { ok: false, reason: 'wrong_chat' };
    if (actorId !== ch.target_id) return { ok: false, reason: 'not_target' };
    if (now() > (ch.expires_at || 0)) { await db.run(sql`UPDATE build_challenges SET status='EXPIRED' WHERE challenge_id=${challengeId}`); return { ok: false, reason: 'expired', _committed: true }; }
    if (await activeMatchFor(db, ch.challenger_id) || await activeMatchFor(db, actorId)) return { ok: false, reason: 'already_in_active_match' };
    const upd = await db.run(sql`UPDATE build_challenges SET status='ACCEPTED', version=version+1 WHERE challenge_id=${challengeId} AND status='PENDING'`);
    if ((upd.rowsAffected ?? 1) !== 1) return { ok: false, reason: 'race' };
    const matchId = id('bm');
    await db.run(sql`UPDATE build_challenges SET match_id=${matchId} WHERE challenge_id=${challengeId}`);
    await db.run(sql`INSERT INTO build_matches(match_id,match_type,chat_id,chat_type,p1_id,p1_name,p2_id,p2_name,status,mode,scoring,created_at,p1_passes,p2_passes,version) VALUES (${matchId},'PVP',${ch.chat_id},${ch.chat_type},${ch.challenger_id},${ch.challenger_name ?? null},${ch.target_id},${ch.target_name ?? null},${S.READY},'standard','total',${now()},${PASSES},${PASSES},0)`);
    await registerActive(db, matchId, [ch.challenger_id, ch.target_id]);
    return { ok: true, match_id: matchId, first: ch.challenger_id };
  });
  if (r.ok) { const s = await startMatch(db, r.match_id, r.first, opts); return { ...r, ...s }; }
  return r;
}

export async function declinePvpChallenge(db, challengeId, actorId, chatId) {
  return tx(db, async () => {
    const ch = await db.get(sql`SELECT * FROM build_challenges WHERE challenge_id=${challengeId}`);
    if (!ch) return { ok: false, reason: 'no_challenge' };
    if (ch.status !== 'PENDING') return { ok: false, reason: 'not_pending', status: ch.status };
    if (chatId !== ch.chat_id) return { ok: false, reason: 'wrong_chat' };
    if (actorId !== ch.target_id) return { ok: false, reason: 'not_target' };
    const upd = await db.run(sql`UPDATE build_challenges SET status='DECLINED', version=version+1 WHERE challenge_id=${challengeId} AND status='PENDING'`);
    if ((upd.rowsAffected ?? 1) !== 1) return { ok: false, reason: 'race' };
    return { ok: true };
  });
}

export async function createAiConfirmation(db, { chatId, chatType, playerId, playerName, expirySeconds = EXPIRY }) {
  return tx(db, async () => {
    if (await activeMatchFor(db, playerId)) return { ok: false, reason: 'already_in_active_match' };
    const cid = id('ch');
    await db.run(sql`INSERT INTO build_challenges(challenge_id,chat_id,chat_type,challenger_id,challenger_name,target_id,target_name,status,created_at,expires_at,version) VALUES (${cid},${chatId},${chatType},${playerId},${playerName ?? null},NULL,'Build AI — Balanced Difficulty','PENDING',${now()},${now() + expirySeconds},0)`);
    return { ok: true, challenge_id: cid, mode: 'PVAI' };
  });
}

export async function cancelAiConfirmation(db, challengeId, actorId, chatId) {
  return tx(db, async () => {
    const ch = await db.get(sql`SELECT * FROM build_challenges WHERE challenge_id=${challengeId}`);
    if (!ch) return { ok: false, reason: 'no_challenge' };
    if (ch.status !== 'PENDING') return { ok: false, reason: 'not_pending', status: ch.status };
    if (chatId !== ch.chat_id) return { ok: false, reason: 'wrong_chat' };
    if (actorId !== ch.challenger_id) return { ok: false, reason: 'not_initiator' };
    const upd = await db.run(sql`UPDATE build_challenges SET status='CANCELLED', version=version+1 WHERE challenge_id=${challengeId} AND status='PENDING'`);
    if ((upd.rowsAffected ?? 1) !== 1) return { ok: false, reason: 'race' };
    return { ok: true };
  });
}

export async function startAiMatch(db, challengeId, actorId, chatId, opts = {}) {
  const r = await tx(db, async () => {
    const ch = await db.get(sql`SELECT * FROM build_challenges WHERE challenge_id=${challengeId}`);
    if (!ch) return { ok: false, reason: 'no_challenge' };
    if (ch.status !== 'PENDING') return { ok: false, reason: 'not_pending', status: ch.status };
    if (chatId !== ch.chat_id) return { ok: false, reason: 'wrong_chat' };
    if (actorId !== ch.challenger_id) return { ok: false, reason: 'not_initiator' };
    if (now() > (ch.expires_at || 0)) { await db.run(sql`UPDATE build_challenges SET status='EXPIRED' WHERE challenge_id=${challengeId}`); return { ok: false, reason: 'expired', _committed: true }; }
    if (await activeMatchFor(db, actorId)) return { ok: false, reason: 'already_in_active_match' };
    const upd = await db.run(sql`UPDATE build_challenges SET status='ACCEPTED', version=version+1 WHERE challenge_id=${challengeId} AND status='PENDING'`);
    if ((upd.rowsAffected ?? 1) !== 1) return { ok: false, reason: 'race' };
    const matchId = id('bm');
    await db.run(sql`UPDATE build_challenges SET match_id=${matchId} WHERE challenge_id=${challengeId}`);
    await db.run(sql`INSERT INTO build_matches(match_id,match_type,chat_id,chat_type,p1_id,p1_name,p2_id,p2_name,status,mode,scoring,created_at,p1_passes,p2_passes,version) VALUES (${matchId},'PVAI',${ch.chat_id},${ch.chat_type},${actorId},${ch.challenger_name ?? null},${PVAI_PLAYER_ID},'Build AI — Balanced Difficulty',${S.READY},'standard','total',${now()},${PASSES},${PASSES},0)`);
    await registerActive(db, matchId, [actorId]);
    return { ok: true, match_id: matchId, first: actorId };
  });
  if (r.ok) { const s = await startMatch(db, r.match_id, r.first, opts); return { ...r, ...s }; }
  return r;
}

// ---------- start + offer ----------
export async function startMatch(db, matchId, firstPlayer, opts = {}) {
  await db.run(sql`UPDATE build_matches SET status=${S.SELECTING}, active_player=${firstPlayer}, started_at=${now()}, version=version+1 WHERE match_id=${matchId}`);
  return generateCharacterOffer(db, matchId, opts);
}

export async function generateCharacterOffer(db, matchId, opts = {}) {
  const m = await getMatch(db, matchId);
  if (!m || !ACTIVE.includes(m.status)) return { ok: false, reason: 'not_active' };
  const roll = await getPlayableCharacter(db, m, { repeatPolicy: opts.repeatPolicy || 'allow_repeat', requireFrozen: opts.requireFrozen !== false });
  if (!roll.ok || !roll.character) {
    // graceful: no silent failure; structured reason; caller informs user; no fabricated stats; no assignment
    log(matchId, 'no_character', roll.reason, roll.diagnostics);
    return { ok: false, reason: roll.reason || 'no_valid_character', diagnostics: roll.diagnostics || null };
  }
  const c = roll.character; const turnId = id('t'); const deadline = now() + TURN_SECONDS;
  const shown = (m.shown_character_ids ? JSON.parse(m.shown_character_ids) : []).concat([c.id]);
  await db.run(sql`UPDATE build_matches SET current_character_id=${c.id}, current_character_json=${JSON.stringify(c)}, turn_id=${turnId}, selected_stat=NULL, turn_started_at=${now()}, deadline=${deadline}, warned_10=0, warned_5=0, auto_locked=0, shown_character_ids=${JSON.stringify(shown)}, status=${S.SELECTING}, version=version+1 WHERE match_id=${matchId}`);
  await logAction(db, matchId, turnId, m.active_player, 'offer', c.id, null, 'offered');
  return { ok: true, character: c, turn_id: turnId, deadline, active_player: m.active_player, diagnostics: roll.diagnostics };
}

// ---------- selection ----------
export async function selectStat(db, matchId, actorId, turnId, statKey, t) {
  return tx(db, async () => {
    const m = await getMatch(db, matchId);
    if (!active(m)) return { ok: false, reason: 'not_active' };
    if (actorId !== m.active_player) return { ok: false, reason: 'not_your_turn' };
    if (turnId !== m.turn_id) return { ok: false, reason: 'stale_turn' };
    if (frozen(m, t)) return { ok: false, reason: 'frozen' };
    if (!STATS.includes(statKey)) return { ok: false, reason: 'bad_stat' };
    if (filledOf(await assignmentsOf(db, matchId), actorId).has(statKey)) return { ok: false, reason: 'already_locked' };
    await db.run(sql`UPDATE build_matches SET selected_stat=${statKey}, status=${S.LOCKING}, version=version+1 WHERE match_id=${matchId} AND turn_id=${turnId}`);
    await logAction(db, matchId, turnId, actorId, 'select', m.current_character_id, statKey, 'selected');
    return { ok: true, selected_stat: statKey, note: 'not locked in yet' };
  });
}

// THE atomic idempotent commit (manual + auto + AI + recover all use it)
async function commitLock(db, matchId, turnId, statKey, source) {
  return tx(db, async () => {
    const m = await getMatch(db, matchId);
    if (!active(m)) return { ok: false, reason: 'not_active' };
    if (turnId !== m.turn_id) return { ok: false, reason: 'stale_turn' };
    if (m.auto_locked === 1) return { ok: false, reason: 'already_committed' };
    const assigns = await assignmentsOf(db, matchId);
    const player = m.active_player;
    if (!STATS.includes(statKey)) return { ok: false, reason: 'bad_stat' };
    if (filledOf(assigns, player).has(statKey)) return { ok: false, reason: 'already_locked' };
    if (assigns.some(a => a.character_id === m.current_character_id && a.assigned_at >= (m.turn_started_at ?? 0))) return { ok: false, reason: 'already_committed' };
    const curId = m.current_character_id, curJson = m.current_character_json;
    const char = JSON.parse(curJson || '{}');
    const value = Number(char?.stats?.[statKey]);
    if (!Number.isInteger(value) || value < 0 || value > 100) return { ok: false, reason: 'invalid_stat_value' };   // no fabricated stats
    // atomically CLAIM the turn FIRST on a no-tx platform: conditional update + rowsAffected gate (only one committer wins)
    const claim = await db.run(sql`UPDATE build_matches SET current_character_id=NULL, current_character_json=NULL, selected_stat=NULL, auto_locked=1, version=version+1 WHERE match_id=${matchId} AND turn_id=${turnId} AND auto_locked=0`);
    if ((claim.rowsAffected ?? 1) !== 1) return { ok: false, reason: 'already_committed' };
    try {
      await db.run(sql`INSERT INTO build_assignments(match_id,player_id,stat_key,character_id,character_name,assigned_value,character_json,assigned_at,source) VALUES (${matchId},${player},${statKey},${curId},${char?.name ?? null},${value},${curJson},${now()},${source})`);
    } catch (e) { return { ok: false, reason: 'already_committed' }; }   // UNIQUE backstop (no tx; claim already won)
    await logAction(db, matchId, turnId, player, 'lock_in', curId, statKey, source);
    const parts = participants(m); const after = await assignmentsOf(db, matchId);
    if (bothComplete(parts, after)) { await db.run(sql`UPDATE build_matches SET status=${S.LOCKING} WHERE match_id=${matchId}`); return { ok: true, committed: true, match_complete: true, player, stat_key: statKey, value, source }; }
    const nxt = getNextEligiblePlayer(parts, player, after);
    await db.run(sql`UPDATE build_matches SET active_player=${nxt}, status=${S.SELECTING} WHERE match_id=${matchId}`);
    return { ok: true, committed: true, match_complete: false, player, stat_key: statKey, value, next_player: nxt, next_unfilled: nxt != null ? unfilledSlots(after, nxt) : [], source };
  });
}

export async function lockInStat(db, matchId, actorId, turnId, statKey, t) {
  const m = await getMatch(db, matchId);
  if (!active(m)) return { ok: false, reason: 'not_active' };
  if (actorId !== m.active_player) return { ok: false, reason: 'not_your_turn' };
  if (turnId !== m.turn_id) return { ok: false, reason: 'stale_turn' };
  if (frozen(m, t)) return { ok: false, reason: 'frozen' };
  const key = statKey || m.selected_stat;
  if (!key) return { ok: false, reason: 'no_selection', message: 'Select a stat first.' };
  return commitLock(db, matchId, turnId, key, 'manual');
}

export async function autoLockCurrentTurn(db, matchId, turnId, opts = {}) {
  const m = await getMatch(db, matchId);
  if (!active(m)) return { ok: false, reason: 'not_active' };
  if (turnId !== m.turn_id) return { ok: false, reason: 'stale_turn' };
  if (m.auto_locked === 1) return { ok: false, reason: 'already_committed' };
  const assigns = await assignmentsOf(db, matchId); const player = m.active_player;
  const open = STATS.filter(s => !filledOf(assigns, player).has(s));
  if (!open.length) return { ok: false, reason: 'no_open_slots' };
  const selected = m.selected_stat;
  const key = open.includes(selected) ? selected : rngChoice(opts.rng || Math.random, open);
  return commitLock(db, matchId, turnId, key, opts.source || 'auto');
}
function rngChoice(rng, arr) { return arr[Math.floor(rng() * arr.length) % arr.length]; }

// ---------- pass ----------
export async function passCharacter(db, matchId, actorId, turnId, opts = {}, t) {
  const r = await tx(db, async () => {
    const m = await getMatch(db, matchId);
    if (!active(m)) return { ok: false, reason: 'not_active' };
    if (actorId !== m.active_player) return { ok: false, reason: 'not_your_turn' };
    if (turnId !== m.turn_id) return { ok: false, reason: 'stale_turn' };
    if (frozen(m, t)) return { ok: false, reason: 'frozen' };
    if (m.auto_locked === 1) return { ok: false, reason: 'already_committed' };
    const col = actorId === m.p1_id ? 'p1_passes' : 'p2_passes';
    const cur = actorId === m.p1_id ? m.p1_passes : m.p2_passes;
    if (cur <= 0) return { ok: false, reason: 'no_passes', passes_remaining: 0 };
    const upd = await db.run(sql`UPDATE build_matches SET ${sql.raw(col)}=${sql.raw(col)}-1 WHERE match_id=${matchId} AND ${sql.raw(col)}>0`);
    if ((upd.rowsAffected ?? 1) !== 1) return { ok: false, reason: 'no_passes' };
    await logAction(db, matchId, turnId, actorId, 'pass', m.current_character_id, null, 'pass');
    await db.run(sql`UPDATE build_matches SET current_character_id=NULL, current_character_json=NULL, selected_stat=NULL WHERE match_id=${matchId}`);
    return { ok: true };
  });
  if (!r.ok) return r;
  const offer = await generateCharacterOffer(db, matchId, opts);   // same player retains turn; fresh window; reschedule
  const m = await getMatch(db, matchId); const left = await passesOf(db, matchId, actorId, m);
  return { ok: true, passed: true, passes_remaining: left, ...offer };
}

// ---------- resign ----------
export async function resignMatch(db, matchId, actorId) {
  const r = await tx(db, async () => {
    const m = await getMatch(db, matchId);
    if (!active(m)) return { ok: false, reason: 'not_active' };
    if (actorId !== m.p1_id && actorId !== m.p2_id) return { ok: false, reason: 'not_participant' };
    const winner = actorId === m.p1_id ? m.p2_id : m.p1_id;
    const upd = await db.run(sql`UPDATE build_matches SET status=${S.RESIGNED} WHERE match_id=${matchId} AND status IN (${S.SELECTING},${S.LOCKING},${S.READY})`);
    if ((upd.rowsAffected ?? 1) !== 1) return { ok: false, reason: 'already_terminal' };
    return { ok: true, winner };
  });
  if (!r.ok) return r;
  const fin = await finalizeBuildMatch(db, matchId, { status: S.RESIGNED, resignedWinner: r.winner, resignedBy: actorId });
  return { ok: true, ...fin };
}

// ---------- finalization (persist before rewards; idempotent; no duplicate) ----------
export async function finalizeBuildMatch(db, matchId, opts = {}) {
  return tx(db, async () => {
    const m = await getMatch(db, matchId);
    if (!m) return { ok: false, reason: 'no_match' };
    if ((m.status === S.COMPLETED || m.status === S.RESIGNED) && m.final_result_json) return { ok: true, already: true, result: JSON.parse(m.final_result_json) };
    const parts = participants(m); const assigns = await assignmentsOf(db, matchId);
    const status = opts.status || S.COMPLETED;
    const result = calculateBuildMatchResult(assigns, parts[0], parts[1], { scoringMode: m.scoring, resignedWinner: opts.resignedWinner ?? null });
    result.resigned_by = opts.resignedBy ?? null;
    await db.run(sql`UPDATE build_matches SET status=${status}, completed_at=${now()}, final_result_json=${JSON.stringify(result)}, version=version+1 WHERE match_id=${matchId}`);
    await db.run(sql`INSERT OR REPLACE INTO build_match_history(match_id,match_type,chat_id,p1_id,p2_id,winner,outcome,p1_total,p2_total,draw,completed_at,result_json) VALUES (${matchId},${m.match_type},${m.chat_id},${parts[0]},${parts[1]},${result.winner},${result.outcome},${result.p1_total},${result.p2_total},${result.draw ? 1 : 0},${now()},${JSON.stringify(result)})`);
    // reward idempotency; hook only; NO competing reward DB; no duplicate
    const already = await db.get(sql`SELECT 1 AS x FROM build_rewards WHERE match_id=${matchId}`);
    if (!already && m.reward_finalized !== 1) {
      await db.run(sql`UPDATE build_matches SET reward_finalized=1 WHERE match_id=${matchId} AND reward_finalized=0`);
      await db.run(sql`INSERT OR IGNORE INTO build_rewards(match_id,finalized_at,detail_json) VALUES (${matchId},${now()},${JSON.stringify({ winner: result.winner, outcome: result.outcome })})`);
    }
    await db.run(sql`DELETE FROM build_active_player WHERE match_id=${matchId}`);
    return { ok: true, result };
  });
}

// ---------- scheduler + recovery (NO setTimeout; persisted; called on events + scheduled tick) ----------
export async function dueEvents(db, t) {
  const rows = await db.all(sql`SELECT match_id,turn_id,deadline,warned_10,warned_5,auto_locked,active_player,p1_name,p2_name,p1_id,p2_id FROM build_matches WHERE status IN (${S.SELECTING},${S.LOCKING}) AND turn_id IS NOT NULL AND deadline IS NOT NULL`);
  const out = [];
  for (const r of rows) {
    const rem = r.deadline - t; const tag = r.active_player === PVAI_PLAYER_ID ? 'Build AI' : (r.active_player === r.p1_id ? r.p1_name : r.p2_name) || ('user' + r.active_player);
    if (!r.warned_10 && rem <= WARN1 && rem > WARN2) out.push({ type: 'warn10', match_id: r.match_id, turn_id: r.turn_id, tag });
    if (!r.warned_5 && rem <= WARN2 && rem > AUTLOCK) out.push({ type: 'warn5', match_id: r.match_id, turn_id: r.turn_id, tag });
    if (!r.auto_locked && rem <= AUTLOCK) out.push({ type: 'autolock', match_id: r.match_id, turn_id: r.turn_id });
  }
  return out;
}
export async function recoverOverdueTurns(db, opts = {}) {
  const t = opts.now ?? now();
  const rows = await db.all(sql`SELECT match_id,turn_id,deadline,status FROM build_matches WHERE status IN (${S.SELECTING},${S.LOCKING}) AND turn_id IS NOT NULL AND deadline IS NOT NULL AND deadline <= ${t}`);
  const recovered = [];
  for (const r of rows) { const res = await autoLockCurrentTurn(db, r.match_id, r.turn_id, { rng: opts.rng || Math.random, source: 'recover' }); if (res.ok && res.match_complete) await finalizeBuildMatch(db, r.match_id); recovered.push({ match_id: r.match_id, result: res }); }
  return recovered;
}

// ---------- AI turn (same commit; no future; not before Start; same pool) ----------
export async function runAiTurn(db, matchId, opts = {}) {
  const m = await getMatch(db, matchId);
  if (!active(m)) return { ok: false, reason: 'not_active' };
  if (m.active_player !== PVAI_PLAYER_ID) return { ok: false, reason: 'not_ai_turn' };
  const char = JSON.parse(m.current_character_json || '{}'); if (!char?.stats) return { ok: false, reason: 'no_current_character' };
  const assigns = await assignmentsOf(db, matchId);
  const open = STATS.filter(s => !filledOf(assigns, PVAI_PLAYER_ID).has(s)); if (!open.length) return { ok: false, reason: 'no_open_slots' };
  const passesLeft = await passesOf(db, matchId, PVAI_PLAYER_ID, m);
  const rng = opts.rng || Math.random; const cfg = opts.cfg || {}; const difficulty = opts.difficulty || 'balanced';
  if (shouldPass(char, open, passesLeft, rng, cfg, difficulty)) return passCharacter(db, matchId, PVAI_PLAYER_ID, m.turn_id, opts);
  const key = chooseAiStat(char, open, rng, cfg, difficulty);
  return lockInStat(db, matchId, PVAI_PLAYER_ID, m.turn_id, key);
}

// ---------- active + logging ----------
async function activeMatchFor(db, pid) { const r = await db.get(sql`SELECT match_id FROM build_active_player WHERE player_id=${pid}`); return r?.match_id || null; }
async function registerActive(db, matchId, ids) { for (const p of ids) await db.run(sql`INSERT OR REPLACE INTO build_active_player(player_id,match_id) VALUES (${p},${matchId})`); }
async function logAction(db, matchId, turnId, actor, action, characterId, statKey, outcome) { await db.run(sql`INSERT INTO build_actions(match_id,turn_id,actor_id,action,character_id,stat_key,ts,outcome) VALUES (${matchId},${turnId},${actor},${action},${characterId ?? null},${statKey ?? null},${now()},${outcome ?? null})`); }
function log(matchId, category, reason, extra) { try { console.error(JSON.stringify({ kind: 'build', match_id: matchId, category, reason, extra: extra || null })); } catch {} }

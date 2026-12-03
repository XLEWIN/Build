// PHASE 2 — the ONLY impure engine file. Single-row CAS; no multi-statement tx (BEGIN not authorized); outbox inside state.
import { sql } from 'sdk/db';
import { ACTIVE, TERMINAL } from './constants.js';
import { resolveDue, reduce } from './reduce.js';
import { newState, deal, outbox } from './state.js';

const nowSec = () => Date.now() / 1000;

export async function apply(db, matchId, event = null, now = nowSec(), ctx = {}) {
  for (let i = 0; i < 6; i++) {
    const row = await db.get(sql`SELECT state_json, version FROM build_matches WHERE match_id=${matchId}`);
    if (!row) return { ok: false, reason: 'no_match' };
    if (!row.state_json) return { ok: false, reason: 'legacy_no_state' };   // pre-engine match: never crash; Phase 2 leaves it untouched
    let s = JSON.parse(row.state_json);
    s = resolveDue(s, now, ctx);                              // lazy deadlines FIRST
    let out = { state: s };
    if (event) { out = reduce(s, event, now, ctx); if (out.reject) return { ok: false, reason: out.reject }; }
    // resolveDue runs BEFORE reduce (and reduce can create a new turn, incl. an AI turn); re-run AFTER too
    // so an AI turn (and any newly-due instant) is processed in the SAME apply, not waiting for a button/sweep. No extra user click.
    out.state = resolveDue(out.state, now, ctx);
    if (out.state.completedAt && !out.state.result?.sent) { /* result deliver via outbox */ }
    const u = await db.run(sql`UPDATE build_matches SET state_json=${JSON.stringify(out.state)}, status=${out.state.status},
      deadline=${out.state.turn?.deadline ?? null}, version=version+1 WHERE match_id=${matchId} AND version=${row.version}`);
    if ((u.rowsAffected ?? 1) === 1) {
      // single source of truth: a match that reached TERMINAL always frees its players' locks,
      // regardless of which caller applied it (callback / sweep / tickTurns / channel_post / direct apply).
      if (TERMINAL.has(out.state.status)) { try { await releaseLocks(db, matchId); } catch {} }
      return { ok: true, state: out.state };
    }
  }
  return { ok: false, reason: 'contention' };
}

export async function acquireLock(db, playerId, matchId, now = nowSec(), ttl = 1800) {
  const r = await db.run(sql`INSERT INTO build_active_player(player_id,match_id,expires_at) VALUES (${playerId},${matchId},${now + ttl})
    ON CONFLICT(player_id) DO UPDATE SET match_id=excluded.match_id, expires_at=excluded.expires_at WHERE build_active_player.expires_at < ${now}`);
  return (r.rowsAffected ?? 1) === 1;
}
export async function releaseLocks(db, matchId) { await db.run(sql`DELETE FROM build_active_player WHERE match_id=${matchId}`); }

// Self-heal: drop locks for THIS player that can no longer block a real active match —
// expired locks, or locks pointing at a match that already reached TERMINAL (or is unknown).
// Never removes a lock for a match that is still SELECTING/LOCKING_IN. Single statement; no tx.
export async function clearStaleLocks(db, playerId, now = nowSec()) {
  try {
    await db.run(sql`DELETE FROM build_active_player WHERE player_id=${playerId} AND (expires_at < ${now} OR match_id IN (SELECT match_id FROM build_matches WHERE match_id IS NOT NULL AND status NOT IN (${'SELECTING'},${'LOCKING_IN'})))`);
  } catch {}
}

export async function createMatch(db, opts) {
  const now = opts.now ?? nowSec();
  const ids = opts.players.map(p => p.id).filter(i => i !== -1);
  for (const id of ids) { await clearStaleLocks(db, id, now); if (!(await acquireLock(db, id, opts.id, now))) { await releaseLocks(db, opts.id); return { ok: false, reason: 'already_in_match' }; } }
  const s = newState({ ...opts, now });
  deal(s, 0, now); outbox(s, 'panel', { reason: 'start' });
  try {
    await db.run(sql`INSERT INTO build_matches(match_id,match_type,chat_id,chat_type,p1_id,p1_name,p2_id,p2_name,status,scoring,state_json,pool_version,judge_version,deadline,created_at,started_at,version)
      VALUES (${opts.id},${opts.type},${opts.chat.id},${opts.chat.type},${opts.players[0]?.id ?? null},${opts.players[0]?.name ?? null},
      ${opts.players[1]?.id ?? null},${opts.players[1]?.name ?? null},${s.status},${s.scoring},${JSON.stringify(s)},${s.pool_version},${null},${s.turn.deadline},${now},${now},0)`);
  } catch (e) { await releaseLocks(db, opts.id); return { ok: false, reason: 'db_error', error: String(e?.message || e) }; }
  return { ok: true, id: opts.id, state: s };
}

// At-least-once outbox flush; `send` is injected (impure Telegram call). Mark sent with CAS.
export async function flush(db, matchId, send, now = nowSec(), ctx = {}) {
  const row = await db.get(sql`SELECT state_json, version FROM build_matches WHERE match_id=${matchId}`); if (!row?.state_json) return { sent: 0 };
  const s = JSON.parse(row.state_json); let sent = 0;
  const pending = s.outbox.filter(i => !i.sent && (i.at == null || i.at <= now));
  const panels = pending.filter(i => i.kind === 'panel');
  for (const p of panels.slice(0, -1)) p.sent = true;      // coalesce: only latest panel state is sent (<=1 edit/s per panel)
  for (const item of s.outbox) {
    if (item.sent || (item.at != null && item.at > now)) continue;
    try { const r = await send(item, s, ctx); if (r?.message_id) item.sentMessageId = r.message_id; item.sent = true; sent++; }
    catch (e) { item.tries = (item.tries || 0) + 1; }      // keep for later sweep
  }
  await db.run(sql`UPDATE build_matches SET state_json=${JSON.stringify(s)} WHERE match_id=${matchId} AND version=${row.version}`);
  return { sent, blocked: !!s.blocked };
}

export async function setTgRetry(db, chatId, until) { try { await db.run(sql`INSERT OR REPLACE INTO tg_retry(chat_id,retry_after) VALUES (${chatId},${until})`); } catch {} }
export async function getTgRetry(db, chatId) { try { return Number((await db.get(sql`SELECT retry_after FROM tg_retry WHERE chat_id=${chatId}`))?.retry_after ?? 0); } catch { return 0; } }

// PHASE 2 lazy time: every event starts with a bounded sweep; no setTimeout/cron.
export async function sweepDue(db, now = nowSec(), limit = 5, send = null, ctx = {}) {
  const rows = await db.all(sql`SELECT match_id FROM build_matches WHERE state_json IS NOT NULL AND status IN (${'SELECTING'},${'LOCKING_IN'}) AND deadline <= ${now + 3} ORDER BY deadline LIMIT ${limit}`);
  const out = [];
  for (const r of rows) { const res = await apply(db, r.match_id, null, now, ctx); if (res.ok) { if (send) await flush(db, r.match_id, send, now); if (TERMINAL.has(res.state.status)) await releaseLocks(db, r.match_id); out.push({ match_id: r.match_id, status: res.state.status }); } }
  return out;
}

export async function dedupeUpdate(db, updateId, now = nowSec()) {
  if (updateId == null) return true;                      // CLI/manual runs have no update_id
  const r = await db.run(sql`INSERT OR IGNORE INTO processed_updates(update_id,ts) VALUES (${updateId},${now})`);
  return (r.rowsAffected ?? 1) === 1;                     // false = redelivery; ignore
}

export async function rateLimit(db, key, max, now = nowSec(), window = 60) {
  const row = await db.get(sql`SELECT window_start,n FROM rate_limit WHERE key=${key}`);
  if (!row || now - row.window_start >= window) { await db.run(sql`INSERT OR REPLACE INTO rate_limit(key,window_start,n) VALUES (${key},${now},1)`); return true; }
  if (row.n >= max) return false;
  await db.run(sql`UPDATE rate_limit SET n=n+1 WHERE key=${key}`); return true;
}

export async function getState(db, matchId) { const r = await db.get(sql`SELECT state_json FROM build_matches WHERE match_id=${matchId}`); return r ? JSON.parse(r.state_json) : null; }

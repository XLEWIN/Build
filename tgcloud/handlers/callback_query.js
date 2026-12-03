// PHASE 2 slim callback handler. Every action -> `apply` (CAS) + outbox flush; actor/turn/status validated in pure reducer.
import { api, db } from 'sdk';
import { parseCb, noopKv } from '../lib/render/keyboards.js';
import { esc } from '../lib/render/panel.js';
import { logBuild } from '../lib/core/safe.js';
import { dedupeUpdate, sweepDue, apply, flush, getState, releaseLocks, rateLimit } from '../lib/engine/store.js';
import { declinePvpChallenge, cancelAiConfirmation, acceptPvpChallenge, startAiMatch } from '../lib/engine/challenge.js';
import { sendOutboxItem, sendStatePanel } from '../lib/render/statePanel.js';
import { TERMINAL } from '../lib/engine/constants.js';
import { policyContext } from '../lib/engine/policy.js';

const answer = async (q, text, alert = false) => { try { await api.answerCallbackQuery({ callback_query_id: q.id, text, show_alert: alert }); } catch {} };
const editTerminal = async (q, text) => { try { await api.editMessageText({ chat_id: q.message?.chat?.id, message_id: q.message?.message_id, text, reply_markup: noopKv() }); } catch {} };

export default async function (q, ctx = {}) {
  const d = parseCb(q.data || '');
  if (d.ns !== 'b') return;
  try {
    if (!await dedupeUpdate(db, ctx?.update?.update_id)) return;
    const ctx = await policyContext(db);
    await sweepDue(db, undefined, 5, null, ctx);
    const actor = q.from?.id ?? 0, chatId = q.message?.chat?.id ?? 0;
    const action = d.action, cid = d.match_id, turnId = d.turn_id;
    if (action === 'accept') { const r = await acceptPvpChallenge(db, cid, actor, chatId); await answer(q, r.ok ? 'Match started!' : reason(r)); if (r.ok) await afterStart(r.match_id, q); return; }
    if (action === 'start_ai') { const r = await startAiMatch(db, cid, actor, chatId); await answer(q, r.ok ? 'Match started!' : reason(r)); if (r.ok) await afterStart(r.match_id, q); return; }
    if (action === 'decline') { const r = await declinePvpChallenge(db, cid, actor, chatId); await answer(q, r.ok ? 'Declined.' : reason(r)); if (r.ok) await editTerminal(q, '❌ Challenge declined.'); return; }
    if (action === 'cancel_ai') { const r = await cancelAiConfirmation(db, cid, actor, chatId); await answer(q, r.ok ? 'Cancelled.' : reason(r)); if (r.ok) await editTerminal(q, '❌ Match cancelled.'); return; }

    const map = { select: 'SELECT', lock: 'LOCK', pass: 'PASS', resign: 'RESIGN_ASK', resign_confirm: 'RESIGN', resign_cancel: 'RESIGN_CANCEL', claim: 'CLAIM_TIMEOUT' };
    const type = map[action];
    if (!type) { await answer(q, 'Unknown action.'); return; }
    const ev = { type, actor, turnId };
    if (type === 'SELECT') ev.stat = d.extra;             // LOCK deliberately ignores callback stat (B21)
    const r = await apply(db, cid, ev, undefined, ctx);
    await answer(q, r.ok ? 'OK' : reason(r), !r.ok);
    if (r.ok) {
      await flush(db, cid, async (item, s) => sendOutboxItem(s, item));
      const s = await getState(db, cid);
      if (s && TERMINAL.has(s.status)) await releaseLocks(db, cid);
    }
  } catch (e) { logBuild('callback', 'unexpected', String(e?.message || e), { match: d.match_id }); await answer(q, 'Error. Try again.'); }
}

async function afterStart(matchId, q) {
  try { await api.editMessageReplyMarkup({ chat_id: q.message?.chat?.id, message_id: q.message?.message_id, reply_markup: noopKv() }); } catch {}
  const s = await getState(db, matchId); if (s) await sendStatePanel(s);
}

function reason(r) {
  const m = { frozen: 'Too late — turn frozen.', stale_turn: 'Stale turn.', not_your_turn: 'Not your turn.', not_participant: 'Not a participant.',
    already_locked: 'Already locked.', no_passes: 'No passes left.', no_selection: 'Select a stat first.', already_committed: 'Already committed.',
    not_pending: 'Already answered.', not_authorized: 'Only the challenged user / initiator.', wrong_chat: 'Wrong chat.', expired: 'Challenge expired.',
    pool_not_ready: 'Character pool is being prepared.', already_in_match: 'You have an active match.', not_overdue: 'Not overdue yet.', not_opponent: 'Only the opponent.',
    terminal: 'Match finished.', db_error: 'Database error. Try again.', contention: 'Busy — try again.' };
  return m[r.reason] || ('Can\'t: ' + (r.reason || 'error'));
}

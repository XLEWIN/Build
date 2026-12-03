// PHASE 4 slim callback handler: answerCallbackQuery once in finally; tgSafe I/O; outbox; CAS; no silent swallow.
import { db } from 'sdk';
import { parseCb, noopKv } from '../lib/render/keyboards.js';
import { esc } from '../lib/render/panel.js';
import { logBuild } from '../lib/core/safe.js';
import { tgSafe, answerCallback, stripTags } from '../lib/tg.js';
import { dedupeUpdate, sweepDue, apply, flush, getState, releaseLocks, setTgRetry, getTgRetry } from '../lib/engine/store.js';
import { declinePvpChallenge, cancelAiConfirmation, acceptPvpChallenge, startAiMatch } from '../lib/engine/challenge.js';
import { sendOutboxItem, sendStatePanel } from '../lib/render/statePanel.js';
import { TERMINAL } from '../lib/engine/constants.js';
import { policyContext } from '../lib/engine/policy.js';

export default async function (q, ctx = {}) {
  const d = parseCb(q.data || '');
  if (d.ns !== 'b') return;
  let msg = 'OK', alert = false;
  try {
    if (!await dedupeUpdate(db, ctx?.update?.update_id)) return;
    const persistRetry = (chatId, until) => setTgRetry(db, chatId, until);
    const pctx = { ...(await policyContext(db)), persistRetry };
    await sweepDue(db, undefined, 5, null, pctx);
    const actor = q.from?.id ?? 0, chatId = q.message?.chat?.id ?? 0;
    const action = d.action, cid = d.match_id, turnId = d.turn_id;
    const send = (params) => tgSafe('sendMessage', { chat_id: chatId, ...params }, { chatId, persistRetry });

    if (action === 'accept') { const r = await acceptPvpChallenge(db, cid, actor, chatId); msg = r.ok ? 'Match started!' : reason(r); if (r.ok) await tryAfterStart(r.match_id, q, pctx); }
    else if (action === 'start_ai') { const r = await startAiMatch(db, cid, actor, chatId); msg = r.ok ? 'Match started!' : reason(r); if (r.ok) await tryAfterStart(r.match_id, q, pctx); }
    else if (action === 'decline') { const r = await declinePvpChallenge(db, cid, actor, chatId); msg = r.ok ? 'Declined.' : reason(r); if (r.ok) await tgSafe('editMessageText', { chat_id: chatId, message_id: q.message?.message_id, text: '❌ Challenge declined.', reply_markup: noopKv() }, { chatId, persistRetry }); }
    else if (action === 'cancel_ai') { const r = await cancelAiConfirmation(db, cid, actor, chatId); msg = r.ok ? 'Cancelled.' : reason(r); if (r.ok) await tgSafe('editMessageText', { chat_id: chatId, message_id: q.message?.message_id, text: '❌ Match cancelled.', reply_markup: noopKv() }, { chatId, persistRetry }); }
    else {
      const map = { select: 'SELECT', lock: 'LOCK', pass: 'PASS', resign: 'RESIGN_ASK', resign_confirm: 'RESIGN', resign_cancel: 'RESIGN_CANCEL', claim: 'CLAIM_TIMEOUT' };
      const type = map[action];
      if (!type) msg = 'Unknown action.';
      else {
        const ev = { type, actor, turnId }; if (type === 'SELECT') ev.stat = d.extra;   // B21: LOCK ignores callback stat
        const r = await apply(db, cid, ev, undefined, pctx);
        msg = r.ok ? 'OK' : reason(r); alert = !r.ok;
        if (r.ok) {
          const sent = await flush(db, cid, async (item, s, c) => sendOutboxItem(s, item, c), undefined, pctx);
          if (sent.sent) await setTgRetry(db, chatId, 0);
          if (sent.blocked) { await apply(db, cid, { type: 'BLOCKED' }, Date.now() / 1000, pctx); await releaseLocks(db, cid); }
          const s = await getState(db, cid);
          if (s && TERMINAL.has(s.status)) await releaseLocks(db, cid);
        }
      }
    }
  } catch (e) { logBuild('callback', 'unexpected', String(e?.message || e), { match: d.match_id }); msg = 'Error. Try again.'; alert = true; }
  finally { await answerCallback(q, msg, alert); }
}

// match creation already succeeded; a panel-render/Telegram hiccup must NOT report match failure or swallow `msg`. Log it.
async function tryAfterStart(matchId, q, pctx) { try { await afterStart(matchId, q, pctx); } catch (e) { logBuild('callback', 'afterStart', String(e?.message || e), { match: matchId }); } }

async function afterStart(matchId, q, pctx) {
  const chatId = q.message?.chat?.id, messageId = q.message?.message_id;
  const s = await getState(db, matchId); if (!s) return;
  // EDIT the challenge message in place (no separate new panel message, no clear-then-send).
  s.panel.message_id = messageId ?? s.panel.message_id ?? null; s.panel.chat_id = chatId ?? s.chat.id;
  await sendStatePanel(s, pctx, { messageId: s.panel.message_id, chatId });
}

function reason(r) {
  const m = { frozen: 'Too late — turn frozen.', stale_turn: 'Stale turn.', not_your_turn: 'Not your turn.', not_participant: 'Not a participant.',
    already_locked: 'Already locked.', no_passes: 'No passes left.', no_selection: 'Select a stat first.', already_committed: 'Already committed.',
    not_pending: 'Already answered.', not_authorized: 'Only the challenged user / initiator.', wrong_chat: 'Wrong chat.', expired: 'Challenge expired.',
    pool_not_ready: 'Character pool is being prepared.', pool_warming: 'Character pool is being prepared. Try again shortly.', already_in_match: 'You have an active match.', not_overdue: 'Not overdue yet.', not_opponent: 'Only the opponent.',
    terminal: 'Match finished.', db_error: 'Database error. Try again.', contention: 'Busy — try again.' };
  return m[r.reason] || ('Can\'t: ' + (r.reason || 'error'));
}

// PHASE 7 Path B — OFF-PLATFORM exact one-shot scheduler skeleton (CF Durable Object alarm / delayed queue / cron recommended).
// Posts signed `t|...` to a verified PRIVATE channel via a SECOND bot token. Exactly 3 wake-ups/turn; NEVER 1-2s polling.
// Secrets via env only (SECOND_BOT_TOKEN, HEARTBEAT_SECRET, HEARTBEAT_CHAT_ID); nothing printed. Not run live here.
import { scheduleWakeups } from '../tgcloud/lib/heartbeat.js';

export async function emitWakeups(secret, turn, post, now = Date.now() / 1000) {
  const wakes = await scheduleWakeups(secret, { matchId: turn.matchId, turnId: turn.turnId, deadline: turn.deadline, now });
  for (const w of wakes) await post(w);   // scheduler should deliver each `w` at `w.at`; `w.text` is the message
  return wakes;
}

export async function postViaSecondBot(chatId, token, text) {
  // Bot API sendMessage as the SECOND bot (bot must be admin in the private channel). token from env; never logged.
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: chatId, text }) });
  return { ok: res.ok };
}

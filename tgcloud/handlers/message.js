// PHASE 4 slim message handler: commands only; private plain-text lookup; NO group auto-reply; dedupe; lazy sweep; tgSafe I/O.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { characters } from '../schema.js';
import { norm } from '../lib/rarity.js';
import { challengeKv } from '../lib/render/keyboards.js';
import { esc } from '../lib/render/panel.js';
import { logBuild } from '../lib/core/safe.js';
import { tgSafe } from '../lib/tg.js';
import { isBuildCommand, isEligibleReply } from '../lib/auth.js';
import { dedupeUpdate, sweepDue, rateLimit, setTgRetry } from '../lib/engine/store.js';
import { sweepExpired, createPvpChallenge, createAiConfirmation } from '../lib/engine/challenge.js';
import { policyContext } from '../lib/engine/policy.js';

const GROUP = new Set(['group', 'supergroup']);
const display = (u) => u?.username ? '@' + u.username : (((u?.first_name || '') + ' ' + (u?.last_name || '')).trim() || ('user' + u?.id));

export default async function (message, ctx = {}) {
  try {
    if (!await dedupeUpdate(db, ctx?.update?.update_id)) return;
    const persistRetry = (chatId, until) => setTgRetry(db, chatId, until);
    await sweepExpired(db); await sweepDue(db, undefined, 5, null, { ...(await policyContext(db)), persistRetry });
    if (!message?.chat) return;
    const u = message.from, chat = message.chat;
    if (!u || u.is_bot) return;
    const send = (params) => tgSafe('sendMessage', { chat_id: chat.id, ...params }, { chatId: chat.id, persistRetry });

    if (isBuildCommand(message.text)) {
      if (!await rateLimit(db, 'build:u:' + u.id, 3)) { await send({ text: 'Slow down a moment.' }); return; }
      await rateLimit(db, 'build:c:' + chat.id, 10);
      const rt = message.reply_to_message;
      const eligible = isEligibleReply(rt, u, message);
      if (eligible && GROUP.has(chat.type)) {
        const r = await createPvpChallenge(db, { chatId: chat.id, chatType: chat.type, challengerId: u.id, challengerName: display(u), targetId: rt.from.id, targetName: display(rt.from) });
        if (!r.ok) { await send({ text: `Can't start challenge: ${esc(r.reason)}` }); return; }
        await send({ parse_mode: 'HTML', reply_markup: challengeKv(r.challenge_id, 'pvp'), text:
          `⚔️ <b>ANIME BUILD CHALLENGE</b>\n\n<b>Challenger:</b> ${esc(display(u))}\n<b>Opponent:</b> ${esc(display(rt.from))}\n\nTwo players. Five stats. One winner.\n\n<b>Waiting for the opponent's response...</b>` });
        return;
      }
      if (eligible && !GROUP.has(chat.type)) { await send({ text: 'PvP challenges must be used in a group/supergroup by replying to another user.' }); return; }
      const r = await createAiConfirmation(db, { chatId: chat.id, chatType: chat.type, playerId: u.id, playerName: display(u) });
      if (!r.ok) { await send({ text: `Can't start match: ${esc(r.reason)}` }); return; }
      await send({ parse_mode: 'HTML', reply_markup: challengeKv(r.challenge_id, 'pvai'), text:
        `🤖 <b>ANIME BUILD CHALLENGE</b>\n\n<b>Player:</b> ${esc(display(u))}\n<b>Opponent:</b> Build AI — Balanced Difficulty\n\nBuild your anime team against the bot's AI opponent.\n\nComplete five stat slots, use your passes wisely and secure the higher score.` });
      return;
    }
    if (chat.type !== 'private' || !String(message.text || '').trim()) return;
    const n = norm(message.text);
    const card = await db.get(sql`SELECT * FROM characters WHERE nsfw_source=0 AND frozen=1 AND (name_norm=${n} OR name_norm LIKE ${'%' + n + '%'})`).catch(() => null);
    if (card) await send({ parse_mode: 'HTML', text: `${esc(card.display_name)} | ${esc(card.rarity)}\nS${card.strength} Sp${card.speed} A${card.abilities} IQ${card.iq} D${card.durability} | avg ${card.average}` });
    else await send({ text: 'No character found.' });
  } catch (e) { logBuild('message', 'unexpected', String(e?.message || e), { chat: message?.chat?.id }); }
}

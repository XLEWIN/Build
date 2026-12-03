// PHASE 2 slim message handler: command dispatch only; private plain-text lookup; NO group auto-reply (B08);
// dedupe update_id (B12); lazy sweep (B01/B02); no ensureReady rebuild on hot path.
import { api, db } from 'sdk';
import { sql } from 'sdk/db';
import { characters } from '../schema.js';
import { norm } from '../lib/rarity.js';
import { challengeKv } from '../lib/render/keyboards.js';
import { esc } from '../lib/render/panel.js';
import { logBuild } from '../lib/core/safe.js';
import { dedupeUpdate, sweepDue, rateLimit } from '../lib/engine/store.js';
import { sweepExpired, createPvpChallenge, createAiConfirmation } from '../lib/engine/challenge.js';
import { policyContext } from '../lib/engine/policy.js';

const GROUP = new Set(['group', 'supergroup']);
const isBuild = (t) => { const f = String(t || '').trim().split(/\s+/)[0].toLowerCase(); return f === '/build' || f.startsWith('/build@'); };
const display = (u) => u?.username ? '@' + u.username : (((u?.first_name || '') + ' ' + (u?.last_name || '')).trim() || ('user' + u?.id));

export default async function (message, ctx = {}) {
  try {
    if (!await dedupeUpdate(db, ctx?.update?.update_id)) return;   // webhook redelivery -> ignore
    await sweepExpired(db); await sweepDue(db, undefined, 5, null, await policyContext(db));   // lazy deadlines; bounded; no timer (B01/B02)
    if (!message?.chat) return;
    const u = message.from; const chat = message.chat;
    if (!u || u.is_bot) return;                                     // B18: trust is_bot only, never name heuristics

    if (isBuild(message.text)) {
      if (!await rateLimit(db, 'build:u:' + u.id, 3)) { await api.sendMessage({ chat_id: chat.id, text: 'Slow down a moment.' }).catch(() => {}); return; }
      await rateLimit(db, 'build:c:' + chat.id, 10);
      const rt = message.reply_to_message, target = rt?.from;
      const eligible = !!rt && !!target && !target.is_bot && target.id !== u.id && !message.sender_chat && !rt.sender_chat && !rt.is_automatic_forward;
      if (eligible && GROUP.has(chat.type)) {
        const r = await createPvpChallenge(db, { chatId: chat.id, chatType: chat.type, challengerId: u.id, challengerName: display(u), targetId: target.id, targetName: display(target) });
        if (!r.ok) { await api.sendMessage({ chat_id: chat.id, text: `Can't start challenge: ${esc(r.reason)}` }).catch(() => {}); return; }
        await api.sendMessage({ chat_id: chat.id, parse_mode: 'HTML', reply_markup: challengeKv(r.challenge_id, 'pvp'), text:
          `⚔️ <b>ANIME BUILD CHALLENGE</b>\n\n<b>Challenger:</b> ${esc(display(u))}\n<b>Opponent:</b> ${esc(display(target))}\n\nTwo players. Five stats. One winner.\n\n<b>Waiting for the opponent's response...</b>` });
        return;
      }
      if (eligible && !GROUP.has(chat.type)) { await api.sendMessage({ chat_id: chat.id, text: 'PvP challenges must be used in a group/supergroup by replying to another user.' }); return; }
      const r = await createAiConfirmation(db, { chatId: chat.id, chatType: chat.type, playerId: u.id, playerName: display(u) });
      if (!r.ok) { await api.sendMessage({ chat_id: chat.id, text: `Can't start match: ${esc(r.reason)}` }).catch(() => {}); return; }
      await api.sendMessage({ chat_id: chat.id, parse_mode: 'HTML', reply_markup: challengeKv(r.challenge_id, 'pvai'), text:
        `🤖 <b>ANIME BUILD CHALLENGE</b>\n\n<b>Player:</b> ${esc(display(u))}\n<b>Opponent:</b> Build AI — Balanced Difficulty\n\nBuild your anime team against the bot's AI opponent.\n\nComplete five stat slots, use your passes wisely and secure the higher score.` });
      return;
    }

    // NO auto-replies in groups. Private chat plain text = read-only character lookup.
    if (chat.type !== 'private' || !String(message.text || '').trim()) return;
    const n = norm(message.text);
    const card = await db.get(sql`SELECT * FROM characters WHERE nsfw_source=0 AND frozen=1 AND (name_norm=${n} OR name_norm LIKE ${'%' + n + '%'})`).catch(() => null);
    if (card) { await api.sendMessage({ chat_id: chat.id, parse_mode: 'HTML', text:
      `${esc(card.display_name)} | ${esc(card.rarity)}\nS${card.strength} Sp${card.speed} A${card.abilities} IQ${card.iq} D${card.durability} | avg ${card.average}` }); return; }
    await api.sendMessage({ chat_id: chat.id, text: 'No character found.' });
  } catch (e) { logBuild('message', 'unexpected', String(e?.message || e), { chat: message?.chat?.id }); }
}

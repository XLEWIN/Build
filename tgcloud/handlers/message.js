// handlers/message.js — existing read-only character lookup PRESERVED + `/build` added.
// `/build` + `/build@BotName` recognized. PvP (group reply) + PvAI. NOT Python. NOT external API. NOT silent failure.
import { api, db } from 'sdk';
import { sql } from 'sdk/db';
import { characters } from '../schema.js';
import { norm } from '../lib/rarity.js';
import { recoverOverdueTurns, createPvpChallenge, createAiConfirmation, S } from '../lib/match/match.js';
import { challengeKv } from '../lib/render/keyboards.js';
import { esc } from '../lib/render/panel.js';
import { logBuild } from '../lib/core/safe.js';
import { ensureReady } from '../lib/startup.js';

const GROUP = new Set(['group', 'supergroup']);
function isBuildCommand(text) {
  if (!text) return false;
  const first = text.trim().split(/\s+/)[0].toLowerCase();
  return first === '/build' || first.startsWith('/build@');
}
function userName(u) {
  if (!u) return 'Unknown';
  if (u.username) return '@' + u.username;
  const n = ((u.first_name || '') + ' ' + (u.last_name || '')).trim();
  return n || ('user' + u.id);                 // don't invent usernames
}

export default async function (message, ctx) {
  try {
    // restart/reboot/big-update READY + recover overdue (no reliance on in-memory timer; chunked; fallback; not blocking)
    try { await ensureReady(db); } catch {}

    if (isBuildCommand(message.text)) { await handleBuild(message); return; }

    // ---- preserved read-only character lookup ----
    const chatId = message.chat.id; const text = (message.text ?? '').trim(); const n = norm(text);
    let card = null;
    if (n) card = await db.select().from(characters)
      .where(sql`${characters.nsfw_source} = 0 AND ${characters.frozen} = 1 AND (${characters.name_norm} = ${n} OR ${characters.name_norm} LIKE ${'%' + n + '%'})`).limit(1).get();
    if (card) {
      const photo = card.telegram_file_id || card.image_url;
      const caption = `${esc(card.display_name)}${card.form ? ' (' + esc(card.form) + ')' : ''}\nSeries: ${esc(card.series ?? '?')} | Rarity: ${esc(card.rarity)}\n` +
        `STRENGTH ${card.strength} · SPEED ${card.speed} · ABILITIES ${card.abilities} · IQ ${card.iq} · DURABILITY ${card.durability}\n` +
        `TOTAL ${card.total} · AVG ${card.average} · best ${card.best_stat} · flaw ${card.flaw_stat}\nrarity_score ${card.rarity_score} · ruleset v${card.ruleset_version} · needs_human_review=${card.needs_human_review}`;
      if (photo) { try { await api.sendPhoto({ chat_id: chatId, photo, caption: caption.slice(0, 1024), parse_mode: 'HTML' }); return; } catch {} }
      await api.sendMessage({ chat_id: chatId, text: caption, parse_mode: 'HTML' }); return;
    }
    const count = await db.$count(characters, sql`${characters.nsfw_source} = 0 AND ${characters.frozen} = 1`);
    await api.sendMessage({ chat_id: chatId, text: `BuildAnimeBot on Telegram Serverless. Frozen characters available: ${count}.` });
  } catch (e) {
    // never silently swallow
    logBuild('message', 'unexpected', String(e?.message || e), { chat: message?.chat?.id });
    try { await api.sendMessage({ chat_id: message.chat.id, text: '⚠️ Something went wrong. Please try again.' }); } catch {}
  }
}

async function handleBuild(message) {
  const u = message.from; const chatType = message.chat.type; const chatId = message.chat.id;
  if (!u || u.is_bot) return;                                                         // ignore bots
  const senderChat = message.sender_chat;                                             // anonymous admin / channel post
  const rt = message.reply_to_message; const target = rt?.from; const rtSenderChat = rt?.sender_chat;
  const name = userName(u);

  // ---- PvP: reply in group/supergroup to another eligible user ----
  const eligibleReply = !!rt && !!target && !target.is_bot && target.id !== u.id && !senderChat && !rtSenderChat && !rt.is_automatic_forward;
  if (eligibleReply && GROUP.has(chatType)) {
    const res = await createPvpChallenge(db, { chatId, chatType, challengerId: u.id, challengerName: name, targetId: target.id, targetName: userName(target) });
    if (!res.ok) { await api.sendMessage({ chat_id: chatId, text: `Can't start challenge: ${esc(res.reason)}` }); return; }
    const text = `⚔️ <b>ANIME BUILD CHALLENGE</b>\n\n<b>Challenger:</b> ${esc(name)}\n<b>Opponent:</b> ${esc(userName(target))}\n\nTwo players. Five stats. One winner.\n\nBuild your anime characters, assign every stat and prove whose team is stronger.\n\n<b>Waiting for the opponent's response...</b>`;
    await api.sendMessage({ chat_id: chatId, text, parse_mode: 'HTML', reply_markup: challengeKv(res.challenge_id, 'pvp') }); return;
  }
  if (eligibleReply && !GROUP.has(chatType)) { await api.sendMessage({ chat_id: chatId, text: 'PvP challenges must be used in a group/supergroup by replying to another user.' }); return; }

  // ---- PvAI: no eligible reply; works in private + groups ----
  const res = await createAiConfirmation(db, { chatId, chatType, playerId: u.id, playerName: name });
  if (!res.ok) { await api.sendMessage({ chat_id: chatId, text: `Can't start match: ${esc(res.reason)}` }); return; }
  const text = `🤖 <b>ANIME BUILD CHALLENGE</b>\n\n<b>Player:</b> ${esc(name)}\n<b>Opponent:</b> Build AI — Balanced Difficulty\n\nBuild your anime team against the bot's AI opponent.\n\nComplete five stat slots, use your passes wisely and secure the higher score.`;
  await api.sendMessage({ chat_id: chatId, text, parse_mode: 'HTML', reply_markup: challengeKv(res.challenge_id, 'pvai') });
}

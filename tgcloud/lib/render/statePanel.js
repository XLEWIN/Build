// PHASE 2 panel from the authoritative state doc. BOTH teams visible; no raw current-stat dump; escaped; image/text fallback.
import { api } from 'sdk';
import { STATS, STAT_ICON, STAT_LABEL } from '../engine/constants.js';
import { esc } from './panel.js';
import { matchKv, noopKv } from './keyboards.js';

function slots(build) { return STATS.map(k => build[k] ? `${STAT_ICON[k]} ${STAT_LABEL[k]} — ${esc(build[k].card?.name || '?')} — <b>${build[k].value}</b>` : `${STAT_ICON[k]} ${STAT_LABEL[k]} — Empty`); }

export function caption(s, activeName, note = '') {
  const cur = s.turn.card;
  const mine = s.players.find(p => p.id === activeName?.id) || s.players[s.turn.active];
  const lines = ['⚔️ <b>ANIME BUILD BATTLE</b>', ''];
  if (cur) lines.push(`<b>Current Character:</b> ${esc(cur.name)}`, `<b>Rarity:</b> ${esc(cur.rarity)}`);
  lines.push(`<b>Current Turn:</b> ${esc(mine.name)}${mine.kind === 'ai' ? ' 🤖' : ''}`,
    `<b>Remaining Passes:</b> ${mine.passes}`, '', `<b>YOUR BUILD — ${esc(mine.name)}</b>`, ...slots(mine.build), '');
  for (const p of s.players) if (p !== mine) lines.push(`<b>OTHER TEAM — ${esc(p.name)}</b> (passes ${p.passes})`, ...slots(p.build), '');
  lines.push(s.turn.deadline ? `⏳ Locks at ${new Date(s.turn.deadline * 1000).toISOString().slice(11, 19)} UTC` : '');
  if (s.confirmResign != null) lines.push('🏳 Resign confirmation pending.');
  if (s.turn.selected) lines.push(`Selected: ${STAT_ICON[s.turn.selected]} ${STAT_LABEL[s.turn.selected]} (tap Lock In)`);
  if (note) lines.push(esc(note));
  return lines.filter(Boolean).join('\n');
}

export function kvFor(s) {
  const p = s.players[s.turn.active];
  const open = STATS.filter(k => !p.build[k]);
  const kv = matchKv(s.id, s.turn.id || 'x', open, s.turn.selected, p.passes);
  if (p.kind === 'human') kv.inline_keyboard.push([{ text: '⏱ Claim timeout', callback_data: `b|${s.id}|claim|${s.turn.id}` }]);
  return kv;
}

export async function sendStatePanel(s, note = '') {
  const text = caption(s, s.players[s.turn.active], note); const kv = kvFor(s);
  const img = s.turn.card?.image_ref; const chatId = s.panel.chat_id || s.chat.id;
  try {
    if (s.panel.message_id && img) return await api.editMessageMedia({ chat_id: chatId, message_id: s.panel.message_id, media: { type: 'photo', media: img, caption: text.slice(0, 1024), parse_mode: 'HTML' }, reply_markup: kv });
    if (s.panel.message_id) return await api.editMessageText({ chat_id: chatId, message_id: s.panel.message_id, text, parse_mode: 'HTML', reply_markup: kv });
  } catch {}
  // benign "not modified" or media constraints -> keep single authoritative panel; send replacement once
  try { const r = await api.sendMessage({ chat_id: chatId, text, parse_mode: 'HTML', reply_markup: kv }); s.panel.message_id = r?.message_id ?? null; s.panel.kind = 'text'; return r; }
  catch (e) { const r = await api.sendMessage({ chat_id: chatId, text: text.replace(/<[^>]+>/g, ''), reply_markup: kv }).catch(() => null); s.panel.message_id = r?.message_id ?? null; return r; }
}

export async function sendOutboxItem(s, item) {
  if (item.kind === 'panel') return sendStatePanel(s, item.payload?.reason ? '' : '');
  if (item.kind === 'warn') return api.sendMessage({ chat_id: s.chat.id, text: `⏳ ${esc(s.players[s.turn.active]?.name || 'Player')}, ${item.payload.seconds} seconds left to choose your stat!`, parse_mode: 'HTML' });
  if (item.kind === 'result') { const r = s.result; return api.sendMessage({ chat_id: s.chat.id, parse_mode: 'HTML', text:
    `🏆 <b>BUILD BATTLE RESULTS</b>\n<b>Outcome:</b> ${esc(r.outcome)}\n<b>Winner:</b> ${r.winner == null ? 'DRAW' : esc(s.players[r.winner - 1]?.name || '?')}\n` +
    `<b>Totals:</b> ${r.p1_total ?? '—'} – ${r.p2_total ?? '—'}${r.reason ? `\nReason: ${esc(r.reason)}` : ''}` }); }
  return null;
}

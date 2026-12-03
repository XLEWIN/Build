// Live panel: BOTH teams visible; current char+rarity; turn incl. bot; no raw current-stat dump in reply; escaped; photo+kbd; fallback.
import { sql } from 'sdk/db';
import { STATS, STAT_ICON, STAT_LABEL } from './keyboards.js';
export function esc(s) { return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }

function buildMap(assignments, pid) { const m = {}; for (const a of assignments) if (a.player_id === pid) m[a.stat_key] = a; return m; }
function renderSlots(mine, iconLead = '') {
  const out = [];
  for (const k of STATS) {
    if (mine[k]) out.push(`${STAT_ICON[k]} ${STAT_LABEL[k]} — ${esc(mine[k].character_name)} — <b>${mine[k].assigned_value}</b>`);
    else out.push(`${STAT_ICON[k]} ${STAT_LABEL[k]} — Empty`);
  }
  return out;
}

export function renderCaption({ match, char, activeName, openSlots, selected, passesLeft, assignments, playerId,
  note = '', opponentId = null, opponentName = 'Opponent', opponentPasses = null, activeIsBot = false, yourName = 'You' }) {
  const mine = buildMap(assignments, playerId);
  const theirs = opponentId != null ? buildMap(assignments, opponentId) : {};
  const lines = [
    '⚔️ <b>ANIME BUILD BATTLE</b>', '',
    `<b>Current Character:</b> ${esc(char.name)}`,
    `<b>Rarity:</b> ${esc(char.rarity)}`,
    `<b>Current Turn:</b> ${esc(activeName)}${activeIsBot ? ' 🤖' : ''}`,
    `<b>Remaining Passes:</b> ${passesLeft}`,
    '', `<b>YOUR BUILD — ${esc(yourName)}</b>`, ...renderSlots(mine),
  ];
  // OTHER TEAM clearly visible
  lines.push('', `<b>OTHER TEAM — ${esc(opponentName)}</b>` + (opponentPasses != null ? ` (passes ${opponentPasses})` : ''), ...renderSlots(theirs));
  lines.push('', '<b>Select the stat you want to assign.</b>');
  // NOTE: raw current-offer numeric stat dump intentionally NOT shown in reply (per request); assigned values shown above.
  if (selected) lines.push(`Selected: ${STAT_ICON[selected]} ${STAT_LABEL[selected]} (tap Lock In to confirm)`);
  if (note) lines.push(esc(note));
  return lines.join('\n');
}

export async function showPanel(api, db, match, caption, kv, imageRef) {
  const chatId = match.panel_chat_id || match.chat_id; const msgId = match.panel_message_id;
  try {
    if (msgId && imageRef) { await api.editMessageMedia({ chat_id: chatId, message_id: msgId, media: { type: 'photo', media: imageRef, caption, parse_mode: 'HTML' }, reply_markup: kv }); return msgId; }
    if (msgId) { await api.editMessageText({ chat_id: chatId, message_id: msgId, text: caption, parse_mode: 'HTML', reply_markup: kv }); return msgId; }
    return await sendPanel(api, db, match, caption, kv, imageRef);
  } catch (e) {
    if (msgId) { try { await api.editMessageReplyMarkup({ chat_id: chatId, message_id: msgId, reply_markup: { inline_keyboard: [] } }); } catch {} }
    return await sendPanel(api, db, match, caption, kv, imageRef);
  }
}
export async function sendPanel(api, db, match, caption, kv, imageRef) {
  const chatId = match.chat_id; let sent = null;
  if (imageRef) { try { sent = await api.sendPhoto({ chat_id: chatId, photo: imageRef, caption: caption.slice(0, 1024), parse_mode: 'HTML', reply_markup: kv }); }
    catch { sent = await api.sendMessage({ chat_id: chatId, text: caption, parse_mode: 'HTML', reply_markup: kv }); } }
  else sent = await api.sendMessage({ chat_id: chatId, text: caption, parse_mode: 'HTML', reply_markup: kv });
  const msgId = sent?.message_id ?? null;
  await db.run(sql`UPDATE build_matches SET panel_message_id=${msgId}, panel_chat_id=${chatId}, panel_is_media=${imageRef ? 1 : 0}, version=version+1 WHERE match_id=${match.match_id}`).catch(() => {});
  return msgId;
}
export const imageRefFor = (c) => c.telegram_file_id || c.image_url || null;

// PHASE 4 — caption budget + escape-after-truncation + BotApiError recovery + no raw URLs in text.
import { STATS, STAT_ICON, STAT_LABEL } from '../engine/constants.js';
import { esc } from './panel.js';
import { matchKv, noopKv } from './keyboards.js';
import { tgSafe, tg, stripTags } from '../tg.js';
import { logBuild } from '../core/safe.js';

const clip = (x) => String(x ?? '').slice(0, 18);
function slots(build) { return STATS.map(k => build[k] ? `${STAT_ICON[k]} ${STAT_LABEL[k]} — ${clip(build[k].card?.name)} — ${build[k].value}` : `${STAT_ICON[k]} ${STAT_LABEL[k]} — Empty`); }

// raw plain text first (<=900), THEN escape; no markup tags to break; externally sourced names clipped.
export function caption(s) {
  const cur = s.turn?.card;
  const mine = s.players?.[s.turn?.active] || s.players?.[0] || {};
  const lines = ['⚔️ ANIME BUILD BATTLE', ''];
  if (cur) lines.push(`Current Character: ${clip(cur.name)}`, `Rarity: ${String(cur.rarity ?? 'COMMON').slice(0, 18)}`);
  lines.push(`Current Turn: ${clip(mine.name)}${mine.kind === 'ai' ? ' 🤖' : ''}`, `Remaining Passes: ${mine.passes ?? 0}`, '', `YOUR BUILD — ${clip(mine.name)}`, ...slots(mine.build || {}), '');
  for (const p of (s.players || [])) if (p !== mine) lines.push(`OTHER TEAM — ${clip(p.name)} (passes ${p.passes})`, ...slots(p.build || {}), '');
  if (s.turn?.deadline) lines.push(`⏳ Locks at ${new Date(s.turn.deadline * 1000).toISOString().slice(11, 19)} UTC`);
  if (s.confirmResign != null) lines.push('🏳 Resign confirmation pending.');
  if (s.turn?.selected) lines.push(`Selected: ${STAT_ICON[s.turn.selected]} ${STAT_LABEL[s.turn.selected]} (tap Lock In)`);
  return esc(lines.join('\n').slice(0, 900));
}

export function kvFor(s) {
  const p = s.players[s.turn.active];
  const kv = matchKv(s.id, s.turn.id || 'x', STATS.filter(k => !p.build[k]), s.turn.selected, p.passes);
  if (p.kind === 'human') kv.inline_keyboard.push([{ text: '⏱ Claim timeout', callback_data: `b|${s.id}|claim|${s.turn.id}` }]);
  return kv;
}

async function recover(r, fallback, s) {
  if (r.ok) return r.result ?? null;
  if (r.recovery === 'not_modified') return null;
  if (r.recovery === 'no_contest') { s.blocked = true; return null; }
  if (r.recovery === 'strip_entities') { try { return await tg('editMessageText', r.params); } catch { return null; } }
  if (r.recovery === 'text_fallback' || r.recovery === 'resend' || r.recovery === 'other') return fallback();
  return null;   // retry_later / no_contest handled by caller
}

export async function sendStatePanel(s, ctx = {}) {
  const chatId = s.chat.id, meta = { chatId, persistRetry: ctx.persistRetry };
  // never let caption/keyboard construction kill the panel; log + fallback.
  let text = 'Match started.', kv = { inline_keyboard: [] };
  try { text = caption(s); } catch (e) { logBuild('panel', 'caption', String(e?.message || e), { match: s.id }); }
  try { kv = kvFor(s); } catch (e) { logBuild('panel', 'kvFor', String(e?.message || e), { match: s.id }); kv = { inline_keyboard: [] }; }
  const img = s.turn?.card?.image_ref;
  // send a NEW message; prefer keyboard, then retry PLAIN (no reply_markup) so the panel always appears; log failures (tgSafe otherwise swallows).
  const sendFallback = async (withKv) => {
    const params = { chat_id: chatId, text: stripTags(text).slice(0, 900) }; if (withKv) params.reply_markup = kv;
    const r = await tgSafe('sendMessage', params, meta);
    if (r.ok) { s.panel.message_id = r.result?.message_id ?? null; return r.result ?? null; }
    logBuild('panel', 'sendMessage', r.recovery || 'other', { match: s.id, withKv });
    return null;
  };
  const fallback = async () => (await sendFallback(true)) ?? (await sendFallback(false));
  if (s.panel.message_id && img) {
    const r = await recover(await tgSafe('editMessageMedia', { chat_id: chatId, message_id: s.panel.message_id, media: { type: 'photo', media: img, caption: text.slice(0, 1024) }, reply_markup: kv }, meta), fallback, s);
    if (r) return r;
  } else if (s.panel.message_id) {
    const r = await recover(await tgSafe('editMessageText', { chat_id: chatId, message_id: s.panel.message_id, text, parse_mode: 'HTML', reply_markup: kv }, meta), fallback, s);
    if (r) return r;
  }
  return fallback();
}

export async function sendOutboxItem(s, item, ctx = {}) {
  const meta = { chatId: s.chat.id, persistRetry: ctx.persistRetry };
  if (item.kind === 'panel') return sendStatePanel(s, ctx);
  if (item.kind === 'warn') { const r = await tgSafe('sendMessage', { chat_id: s.chat.id, text: `⏳ ${clip(s.players[s.turn.active]?.name || 'Player')}, ${item.payload.seconds} seconds left to choose your stat!` }, meta); if (!r.ok && r.recovery === 'no_contest') s.blocked = true; return r.ok ? r.result : null; }
  if (item.kind === 'result') { const r = s.result || {}; const out = await tgSafe('sendMessage', { chat_id: s.chat.id, text:
    `🏆 BUILD BATTLE RESULTS\nOutcome: ${r.outcome || '—'}\nWinner: ${r.winner == null ? 'DRAW' : clip(s.players[r.winner - 1]?.name || '?')}\nTotals: ${r.p1_total ?? '—'} – ${r.p2_total ?? '—'}` }, meta); if (!out.ok && out.recovery === 'no_contest') s.blocked = true; return out.ok ? out.result : null; }
  return null;
}

// Pure inline-keyboard JSON (Telegram Bot API). Compact callbacks <64 bytes; no serialized state.
export const STATS = ['strength', 'speed', 'abilities', 'iq', 'durability'];
export const STAT_ICON = { strength: '💪', speed: '⚡', abilities: '🔮', iq: '🧠', durability: '🛡️' };
export const STAT_LABEL = { strength: 'Strength', speed: 'Speed', abilities: 'Abilities', iq: 'IQ', durability: 'Durability' };

export const cb = (action, matchId = '-', turnId = '-', extra = '') => (`b|${matchId}|${action}|${turnId}` + (extra ? `|${extra}` : '')).slice(0, 64);
export function parseCb(data) { const p = String(data || '').split('|'); return { ns: p[0] || '', match_id: p[1] || '-', action: p[2] || '', turn_id: p[3] || '-', extra: p[4] || '' }; }
const btn = (text, callback_data) => ({ text, callback_data });

export function challengeKv(challengeId, kind) {
  return kind === 'pvp'
    ? { inline_keyboard: [[btn('✅ Accept', cb('accept', challengeId)), btn('❌ Decline', cb('decline', challengeId))]] }
    : { inline_keyboard: [[btn('⚔️ Start Match', cb('start_ai', challengeId)), btn('❌ Cancel Match', cb('cancel_ai', challengeId))]] };
}

export function matchKv(matchId, turnId, openSlots, selected, passesLeft) {
  const order = [['strength', 'speed'], ['abilities', 'iq'], ['durability']];
  const rows = [];
  const flat = [];
  for (const k of STATS) {
    if (!openSlots.includes(k)) continue; // hide completed; stale rejected server-side
    flat.push(btn((selected === k ? '✅ ' : '') + STAT_ICON[k] + ' ' + STAT_LABEL[k], cb('select', matchId, turnId, k)));
  }
  for (let i = 0; i < flat.length; i += 2) rows.push(flat.slice(i, i + 2));
  rows.push([
    btn(`⏭ Pass (${Math.max(0, passesLeft)})`, cb('pass', matchId, turnId)),
    btn('🔒 Lock In' + (selected ? ' ✅' : ''), cb('lock', matchId, turnId, selected || '')),
    btn('🏳 Resign', cb('resign', matchId, turnId)),
  ]);
  return { inline_keyboard: rows };
}

export function resignConfirmKv(matchId, turnId) {
  return { inline_keyboard: [[btn('🏳 Confirm Resign', cb('resign_confirm', matchId, turnId)), btn('▶️ Continue Match', cb('resign_cancel', matchId, turnId))]] };
}
export const noopKv = () => ({ inline_keyboard: [] });

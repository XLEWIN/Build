// Advance + render + AI + finalize. Reused by handlers + tickTurns. NOT duplicated.
// NOTE: tgcloud has NO setTimeout / persistent timer and NO in-request sleep. No artificial AI delay; no in-request 3s sleep.
// Persisted deadlines + recover + external scheduled tick. TEAM LOCKED then result in same invocation (no guaranteed 3s gap; documented).
import { sql } from 'sdk/db';
import { getMatch, assignmentsOf, generateCharacterOffer, runAiTurn, finalizeBuildMatch, recoverOverdueTurns, dueEvents, PVAI_PLAYER_ID, S } from '../match/match.js';
import { renderCaption, showPanel, imageRefFor, esc } from '../render/panel.js';
import { matchKv, STAT_ICON, STAT_LABEL } from '../render/keyboards.js';
import { STATS } from '../match/scoring.js';

export async function renderMatch(api, db, matchId, note = '') {
  const m = await getMatch(db, matchId); if (!m) return;
  const assigns = await assignmentsOf(db, matchId); const pid = m.active_player;
  const char = JSON.parse(m.current_character_json || '{}'); if (!char?.stats) return;
  const open = STATS.filter(s => !assigns.some(a => a.player_id === pid && a.stat_key === s));
  const name = pid === PVAI_PLAYER_ID ? 'Build AI — Balanced Difficulty' : (pid === m.p1_id ? m.p1_name : m.p2_name);
  const passes = pid === m.p1_id ? m.p1_passes : m.p2_passes;
  const kv = matchKv(matchId, m.turn_id, open, m.selected_stat, passes ?? 0);
  const opponentId = pid === m.p1_id ? m.p2_id : m.p1_id;
  const opponentName = opponentId === PVAI_PLAYER_ID ? 'Build AI — Balanced Difficulty' : (opponentId === m.p1_id ? m.p1_name : m.p2_name);
  const opponentPasses = opponentId === m.p1_id ? m.p1_passes : m.p2_passes;
  const yourName = pid === m.p1_id ? m.p1_name : m.p2_name;
  const caption = renderCaption({ match: m, char, activeName: name || '', openSlots: open, selected: m.selected_stat, passesLeft: passes ?? 0, assignments: assigns, playerId: pid, note,
    opponentId, opponentName: opponentName || 'Opponent', opponentPasses: opponentPasses ?? null, activeIsBot: pid === PVAI_PLAYER_ID, yourName: yourName || 'You' });
  await showPanel(api, db, m, caption, kv, imageRefFor(char));
}

export async function advance(api, db, matchId, last = {}, opts = {}, note = '') {
  const m = await getMatch(db, matchId); if (!m) return;
  if (last.match_complete) { await finalizeBuildMatch(db, matchId, { status: S.COMPLETED }); await sendTeamLockedAndResult(api, db, matchId); return; }
  if ([S.COMPLETED, S.RESIGNED].includes(m.status)) { await sendResult(api, db, matchId); return; }
  const offer = await generateCharacterOffer(db, matchId, opts);
  if (!offer.ok) {
    await finalizeBuildMatch(db, matchId, { status: S.ABORTED });
    await api.sendMessage({ chat_id: m.chat_id, text: '⚠️ No valid character is available right now — the character pool is being prepared. Match paused safely.' }).catch(() => {});
    console.error(JSON.stringify({ kind: 'build', category: 'no_character', match_id: matchId, reason: offer.reason, diagnostics: offer.diagnostics || null }));
    return;
  }
  const m2 = await getMatch(db, matchId);
  if (m2.active_player === PVAI_PLAYER_ID) {
    await renderMatch(api, db, matchId, note || '🤖 Build AI is choosing…');   // show bot's turn + other team
    const res = await runAiTurn(db, matchId, opts.ai || {});
    return advance(api, db, matchId, res, opts, aiNoteOf(res));                 // recurse (bot may continue); note what bot selected
  }
  await renderMatch(api, db, matchId, note);
}

export async function sendTeamLockedAndResult(api, db, matchId) {
  const m = await getMatch(db, matchId); if (!m) return;
  await api.sendMessage({ chat_id: m.chat_id, text: '🔒 <b>TEAM LOCKED IN!</b>\nBoth builds are complete.', parse_mode: 'HTML' }).catch(() => {});
  await sendResult(api, db, matchId);
}

export async function sendResult(api, db, matchId) {
  const m = await getMatch(db, matchId); const res = JSON.parse(m.final_result_json || '{}'); if (!res.outcome) return;
  const p1n = esc(m.p1_name || 'Player 1'); const p2n = esc(m.p2_id === PVAI_PLAYER_ID ? 'Build AI' : (m.p2_name || 'Player 2'));
  const win = res.winner; const winnerName = win == null ? 'DRAW' : (win === m.p1_id ? p1n : p2n);
  const icons = { strength: '💪', speed: '⚡', abilities: '🔮', iq: '🧠', durability: '🛡️' };
  const lines = ['🏆 <b>ANIME BUILD BATTLE — RESULTS</b>', `<b>Winner:</b> ${winnerName}`, `Outcome: ${res.outcome}`,
    `<b>Final Score:</b> ${p1n} ${res.p1_total} – ${res.p2_total} ${p2n}`, `<b>Average:</b> ${p1n} ${res.p1_average} – ${res.p2_average} ${p2n}`,
    `<b>Category Wins:</b> ${res.category_wins.p1}–${res.category_wins.p2} (ties ${res.category_wins.ties})`, '', '<b>Build Comparison</b>'];
  for (const s of res.per_stat) lines.push(`${icons[s.stat]} ${s.stat}: ${esc(s.p1_character_name || '?')} ${s.p1_value} – ${s.p2_value} ${esc(s.p2_character_name || '?')}`);
  lines.push('', 'Winner from aggregate score (not #category wins); exact stable tie → DRAW; no random tie-break.');
  await api.sendMessage({ chat_id: m.chat_id, text: lines.join('\n'), parse_mode: 'HTML' }).catch(() => {});
}

function aiNoteOf(res) {
  if (res?.passed) return '🤖 Build AI passed.';
  if (res?.ok && res.committed) return '🤖 Build AI selected ' + (STAT_ICON[res.stat_key] || '') + ' ' + (STAT_LABEL[res.stat_key] || res.stat_key);
  return '';
}

// scheduler tick (NO setTimeout; persisted; called on events + EXTERNAL scheduled invocation endpoints/tickTurns)
export async function tickTurns(api, db, opts = {}) {
  const t = Date.now() / 1000;
  const recovered = await recoverOverdueTurns(db, { rng: opts.rng || Math.random });
  const due = await dueEvents(db, t);
  for (const ev of due) {
    if (ev.type === 'warn10' || ev.type === 'warn5') {
      const m = await getMatch(db, ev.match_id); const secs = ev.type === 'warn10' ? 10 : 5;
      await api.sendMessage({ chat_id: m.chat_id, text: `⏳ ${esc(ev.tag)}, ${secs} seconds left to choose your stat!`, parse_mode: 'HTML' }).catch(() => {});
      await db.run(sql`UPDATE build_matches SET ${sql.raw(ev.type === 'warn10' ? 'warned_10' : 'warned_5')}=1 WHERE match_id=${ev.match_id}`).catch(() => {});
    }
  }
  for (const r of recovered) { const m = await getMatch(db, r.match_id); if (m && [S.COMPLETED, S.RESIGNED].includes(m.status)) await sendResult(api, db, r.match_id).catch(() => {}); }
  // advance recovered turns to next offers (single authoritative service)
  for (const r of recovered) { if (r.result?.ok) { const m = await getMatch(db, r.match_id); if (m && ![S.COMPLETED, S.RESIGNED].includes(m.status)) await advance(api, db, r.match_id, {}, opts).catch(() => {}); } }
  return { recovered: recovered.length, warnings: due.length };
}



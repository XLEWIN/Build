// PHASE 2 — the whole match is ONE JSON doc. Pure helpers. `card` = immutable snapshot; judge never reads the live pool.
import { STATS, PVAI, TURN_SECONDS, PASSES, STATE_VERSION } from './constants.js';

export const snapshotCard = (row) => ({
  id: String(row.id), name: row.name, series: row.series ?? null, rarity: row.rarity ?? 'COMMON',
  stats: { strength: +row.strength, speed: +row.speed, abilities: +row.abilities, iq: +row.iq, durability: +row.durability },
  image_ref: row.telegram_file_id || row.image_url || null,
  original_rarity_label: row.original_rarity_label ?? null, evaluation_status: row.evaluation_status ?? 'provisional',
});

export function newState({ id, type, chat, players, seed, decks, now, challengeId = null, poolVersion = null, scoring = 'total' }) {
  return {
    v: STATE_VERSION, id, type, chat: { id: chat.id, type: chat.type }, status: 'SELECTING', mode: 'standard', scoring,
    seed: seed >>> 0, challengeId, pool_version: poolVersion ?? null, judge_version: null,
    players: players.map((p, i) => ({ id: p.id, name: p.name, kind: p.kind || (p.id === PVAI ? 'ai' : 'human'),
      passes: PASSES, deck: (decks?.[i] || []).slice(), deckPos: 0, afk: 0, build: {} })),
    turn: { no: 0, active: 0, id: null, card: null, selected: null, startedAt: now, deadline: null, lockAt: null },
    panel: { chat_id: chat.id, message_id: null, kind: 'text' },
    result: null, outbox: [], createdAt: now, startedAt: now, completedAt: null,
    warned: { w10: false, w5: false },
  };
}

// deterministic PRNG (xorshift32) seeded per match; in Phase 3 decks use CSPRNG (B07 already seeded per match here)
export function nextRand(s) { let x = s.seed >>> 0; x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; s.seed = x >>> 0; return s.seed / 4294967296; }

export const filled = (player) => Object.keys(player.build).length;
export const isComplete = (player) => filled(player) >= STATS.length;
export const openSlots = (player) => STATS.filter(k => !player.build[k]);
export const bothComplete = (s) => s.players.every(isComplete);

export function nextEligible(s, current) {
  const n = s.players.length;
  for (let i = 1; i <= n; i++) { const idx = (current + i) % n; if (!isComplete(s.players[idx])) return idx; }
  return null;
}

export function deal(s, idx, now) {
  const p = s.players[idx];
  if (isComplete(p)) return null;
  s.turn.no += 1; s.turn.active = idx; s.turn.id = `t${s.turn.no}-${s.id}`;
  s.turn.card = p.deck[p.deckPos] || null; p.deckPos += 1;
  s.turn.selected = null; s.turn.startedAt = now; s.turn.deadline = now + TURN_SECONDS; s.turn.lockAt = s.turn.deadline - 3;
  s.warned = { w10: false, w5: false };
  return s.turn.card;
}

export function outbox(s, kind, payload, at = null) { const item = { id: `o${s.outbox.length + 1}-${s.turn.id || 'x'}`, kind, payload, tries: 0, at: at ?? null, sent: false }; s.outbox.push(item); return item; }

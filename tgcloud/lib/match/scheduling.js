// Pure turn scheduling. Used by human + AI + timeout.
export const STATS = ['strength', 'speed', 'abilities', 'iq', 'durability'];
export const slotsFilled = (assignments, playerId) => new Set(assignments.filter(a => a.player_id === playerId).map(a => a.stat_key)).size;
export const unfilledSlots = (assignments, playerId) => STATS.filter(s => !assignments.some(a => a.player_id === playerId && a.stat_key === s));
export const isComplete = (assignments, playerId) => slotsFilled(assignments, playerId) >= STATS.length;

export function getNextEligiblePlayer(participants, current, assignments, afterPass = false) {
  if (!participants.length) return null;
  const n = participants.length;
  let start = 0;
  if (current != null && participants.includes(current)) start = participants.indexOf(current) + (afterPass ? 0 : 1);
  const order = Array.from({ length: n }, (_, i) => participants[(start + i) % n]);
  for (const p of order) if (!isComplete(assignments, p)) return p;
  for (const p of participants) if (!isComplete(assignments, p)) return p;
  return null;
}
export const bothComplete = (participants, assignments) => participants.every(p => isComplete(assignments, p));

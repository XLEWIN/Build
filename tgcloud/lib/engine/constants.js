// PHASE 2 — single source of truth for shared constants (B30). Pure; no sdk.
export const STATS = ['strength', 'speed', 'abilities', 'iq', 'durability'];
export const STAT_LABEL = { strength: 'Strength', speed: 'Speed', abilities: 'Abilities', iq: 'IQ', durability: 'Durability' };
export const STAT_ICON = { strength: '💪', speed: '⚡', abilities: '🔮', iq: '🧠', durability: '🛡️' };
export const PVAI = -1;
export const TURN_SECONDS = 30;
export const AUTLOCK_LEAD = 3;          // auto-lock instant == freeze instant (end of the 30s window; no extra 3s)
export const WARN1 = 10, WARN2 = 5;
export const PASSES = 2;
export const MAX_DECK = 8;              // 5 slots + 2 passes + 1 spare
export const MAX_RESOLVE_STEPS = 20;
export const TERMINAL = new Set(['COMPLETED', 'RESIGNED', 'TIMEOUT_FORFEIT', 'NO_CONTEST', 'CANCELLED', 'DECLINED', 'EXPIRED', 'ABORTED']);
export const ACTIVE = new Set(['SELECTING', 'LOCKING_IN']);
export const JUDGE_VERSION = 'judge-v1.0-phase2';
export const STATE_VERSION = 1;

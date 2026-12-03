// Balanced OFFLINE AI. No external LLM. No future info. Same pool/rules/commit. Default balanced; easy/hard.
import { STATS } from './scoring.js';
import { unfilledSlots } from './scheduling.js';

export function chooseAiStat(char, openSlots, rng, cfg = {}, difficulty = 'balanced') {
  if (!openSlots.length) throw new Error('no open slots');
  const weights = cfg.weights || {};
  const ranked = openSlots.map(k => [k, Number(char.stats[k]) * Number(weights[k] ?? 1)]).sort((a, b) => b[1] - a[1]);
  const best = ranked[0][0], second = ranked[1] ? ranked[1][0] : best;
  if (difficulty === 'easy') return (rng() < 0.5 && ranked.length > 1) ? rngChoice(rng, openSlots) : best;
  if (difficulty === 'hard') return (rng() < 0.05 && ranked.length > 1) ? second : best;
  const pBest = cfg.ai_balanced_best ?? 0.70, pSecond = cfg.ai_balanced_second ?? 0.20; // ~70/20/10
  const r = rng();
  if (r < pBest) return best;
  if (r < pBest + pSecond) return second;
  const others = openSlots.filter(s => s !== best && s !== second);
  return others.length ? rngChoice(rng, others) : (ranked.length > 1 ? second : best);
}
function rngChoice(rng, arr) { return arr[Math.floor(rng() * arr.length) % arr.length]; }

export function shouldPass(char, openSlots, passesRemaining, rng, cfg = {}, difficulty = 'balanced') {
  if (passesRemaining <= 0 || !openSlots.length) return false;
  const weights = cfg.weights || {};
  const bestVal = Math.max(0, ...openSlots.map(k => Number(char.stats[k]) * Number(weights[k] ?? 1)));
  if (bestVal >= (cfg.ai_pass_threshold ?? 35)) return false;
  const prob = difficulty === 'easy' ? (cfg.ai_easy_pass_probability ?? 0.40)
    : difficulty === 'hard' ? (cfg.ai_hard_pass_probability ?? 0.10) : (cfg.ai_pass_probability ?? 0.25);
  return rng() < prob;
}

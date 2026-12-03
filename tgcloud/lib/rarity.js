// BuildAnimeBot — rarity + power scaling (MASTER_PROMPT v1.0; pure code, NOT the LLM).
// Your bot's OWN ruleset. NOT original-game data. Original game only has LEGENDARY/MYTHICAL labels.
export const RULESET = '1.0';
export const TIERS = ['COMMON', 'UNCOMMON', 'RARE', 'EPIC', 'LEGENDARY', 'MYTHICAL'];
export const QUOTA = { COMMON: 0.35, UNCOMMON: 0.30, RARE: 0.20, EPIC: 0.10, LEGENDARY: 0.04, MYTHICAL: 0.01 };
export const STATS = ['strength', 'speed', 'abilities', 'iq', 'durability'];

// ---- stats validation ----
export const clamp100 = (n) => Math.max(0, Math.min(100, Math.round(Number(n) || 0)));
export function validateStats(s) {
  for (const k of STATS) if (!Number.isInteger(s[k]) || s[k] < 0 || s[k] > 100) throw new Error('bad stat ' + k);
  return true;
}
export const totalOf = (s) => STATS.reduce((a, k) => a + s[k], 0);
export const averageOf = (s) => +(totalOf(s) / 5).toFixed(2);
export const bestStat = (s) => STATS.slice().sort((a, b) => s[b] - s[a])[0];
export const flawStat = (s) => STATS.slice().sort((a, b) => s[a] - s[b])[0];

// flaw rule (MASTER_PROMPT): non-Mythical >=1 stat >=25 below highest AND >=1 below 55 (unless lore);
// Mythical <=1 stat >95 AND defensible lowest. We only CHECK + flag; we don't inflate stats.
export function flawRuleStatus(s, rarity) {
  const vals = STATS.map(k => s[k]); const hi = Math.max(...vals), lo = Math.min(...vals);
  const gap25 = hi - lo >= 25;
  const mythical = rarity === 'MYTHICAL';
  const ok = mythical ? (lo >= 40 && vals.filter(v => v > 95).length <= 1) : gap25;
  return { gap25, lowest: lo, highest: hi, mythicalCap: vals.filter(v => v > 95).length <= 1, ok };
}

// ---- popularity percentile across WHOLE imported pool (code, not LLM) ----
export function percentiles(values) { // numbers|null[] -> per-source 0-100 percentile
  const present = values.filter(v => typeof v === 'number'); const n = present.length;
  return values.map(v => {
    if (typeof v !== 'number' || n <= 1) return typeof v === 'number' ? 100 : null;
    const less = present.filter(x => x < v).length, eq = present.filter(x => x === v).length;
    return +(((less + (eq - 1) / 2) / (n - 1)) * 100).toFixed(2);
  });
}

// ---- rarity score + tier (exact MASTER_PROMPT formula + guardrails) ----
export function tierOf(score) {
  if (score >= 93) return 'MYTHICAL';
  if (score >= 82) return 'LEGENDARY';
  if (score >= 70) return 'EPIC';
  if (score >= 55) return 'RARE';
  if (score >= 38) return 'UNCOMMON';
  return 'COMMON';
}
export function rarityScore({ fame_score, power_score, significance_score }) {
  return +(0.40 * fame_score + 0.35 * power_score + 0.25 * significance_score).toFixed(2);
}
export function applyGuardrails(tier, { fame_score, power_score, significance_score, role_main }) {
  let t = tier;
  const mythicalOk = (fame_score >= 90 || significance_score >= 95) && significance_score >= 85;
  const legendaryOk = fame_score >= 70 || (power_score >= 88 && significance_score >= 75);
  if (t === 'MYTHICAL' && !mythicalOk) t = 'LEGENDARY';
  if (t === 'LEGENDARY' && !legendaryOk) t = 'EPIC';
  if (!(power_score >= 70) && TIERS.indexOf(t) > TIERS.indexOf('EPIC')) t = 'EPIC';        // famous-but-weak cap
  if (!(significance_score >= 70) && TIERS.indexOf(t) > TIERS.indexOf('EPIC')) t = 'EPIC'; // strong-but-obscure cap
  if (!role_main && !(fame_score >= 60) && TIERS.indexOf(t) > TIERS.indexOf('UNCOMMON')) t = 'UNCOMMON'; // background cap
  return t;
}

// ---- quota enforcement (demote lowest rarity_score in over-quota tiers) ----
export function enforceQuotas(rows, key = 'rarity') { // rows: [{rarity_score, rarity, nsfw_source?}]
  const usable = rows.filter(r => !r.nsfw_source); const N = usable.length || 1;
  const cap = (tier) => tier === 'MYTHICAL' ? Math.max(1, Math.floor(N * QUOTA[tier])) : Math.floor(N * QUOTA[tier]);
  for (const tier of TIERS) {
    const members = usable.filter(r => r[key] === tier).sort((a, b) => a.rarity_score - b.rarity_score);
    let over = members.length - cap(tier);
    for (let i = 0; over > 0 && i < members.length; i++, over--) {
      const idx = TIERS.indexOf(members[i][key]); if (idx > 0) { members[i][key] = TIERS[idx - 1]; members[i]._demoted = true; }
    }
  }
  const myth = usable.filter(r => r[key] === 'MYTHICAL').sort((a, b) => b.rarity_score - a.rarity_score);
  myth.slice(cap('MYTHICAL')).forEach(r => { r[key] = 'LEGENDARY'; r._demoted = true; });
  return rows;
}

// ---- normalization + form variants ----
export const norm = (s) => (s || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();
export const swapped = (s) => { const t = norm(s).split(' '); return t.length > 1 ? t.slice().reverse().join(' ') : ''; };
export const slugify = (s) => norm(s).replace(/\s+/g, '-');

// keep original-game rarity label SEPARATE; never map automatically to bot tier
export const ORIGINAL_LABELS = ['LEGENDARY', 'MYTHICAL'];

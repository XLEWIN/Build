// PHASE 6 — generates a VERSIONED, bot-owned, curated seed pool (>=MIN_POOL) for playability while real LLM evaluation is unavailable.
// NOT official Roblox data. NOT canon-verified. NOT external-LLM-verified. needs_human_review=1. Deterministic; never regenerated per match.
import { writeFileSync, mkdirSync } from 'node:fs';
mkdirSync(new URL('../seeds/', import.meta.url), { recursive: true });
const names = [
  ['Ichigo Kurosaki','Bleach'],['Roronoa Zoro','ONE PIECE'],['Monkey D. Luffy','ONE PIECE'],['Naruto Uzumaki','Naruto'],
  ['Son Goku','Dragon Ball Z'],['Saitama','One-Punch Man'],['Sasuke Uchiha','Naruto'],['Kakashi Hatake','Naruto'],
  ['Shikamaru Nara','Naruto'],['Portgas D. Ace','ONE PIECE'],['Aokiji','ONE PIECE'],['Marco','ONE PIECE'],
  ['Whitebeard','ONE PIECE'],['Sanji','ONE PIECE'],['Nami','ONE PIECE'],['Robin','ONE PIECE'],['Franky','ONE PIECE'],
  ['Brook','ONE PIECE'],['Buggy','ONE PIECE'],['Koby','ONE PIECE'],['Todoroki Shoto','My Hero Academia'],
  ['Izuku Midoriya','My Hero Academia'],['Bakugo Katsuki','My Hero Academia'],['All Might','My Hero Academia'],
  ['Eren Yeager','Attack on Titan'],['Mikasa Ackerman','Attack on Titan'],['Levi Ackerman','Attack on Titan'],
  ['Armin Arlert','Attack on Titan'],['Light Yagami','Death Note'],['L','Death Note'],['Edward Elric','Fullmetal Alchemist'],
  ['Alphonse Elric','Fullmetal Alchemist'],['Roy Mustang','Fullmetal Alchemist'],['Guts','Berserk'],
  ['Killua Zoldyck','Hunter x Hunter'],['Gon Freecss','Hunter x Hunter'],['Hisoka','Hunter x Hunter'],
  ['Netero','Hunter x Hunter'],['Leorio','Hunter x Hunter'],['Asta','Black Clover'],['Yuno','Black Clover'],
  ['Tanjiro Kamado','Demon Slayer'],['Nezuko Kamado','Demon Slayer'],['Zenitsu','Demon Slayer'],['Inosuke','Demon Slayer'],
  ['Muzan Kibutsuji','Demon Slayer'],['Gojo Satoru','Jujutsu Kaisen'],['Yuji Itadori','Jujutsu Kaisen'],
  ['Megumi Fushiguro','Jujutsu Kaisen'],['Sukuna','Jujutsu Kaisen'],['Vegeta','Dragon Ball Z'],
  ['Frieza','Dragon Ball Z'],['Piccolo','Dragon Ball Z'],['Gohan','Dragon Ball Z'],['Trunks','Dragon Ball Z'],
  ['Jotaro Kujo','JoJo'],['Dio Brando','JoJo'],['Joseph Joestar','JoJo'],['Grid','Solo Leveling'],
  ['Sung Jin-Woo','Solo Leveling'],['Subaru Natsuki','Re:Zero'],['Rem','Re:Zero'],['Emilia','Re:Zero'],
];
const realImages = {
  'Ichigo Kurosaki':'https://s4.anilist.co/file/anilistcdn/character/large/b5-a7bkJgjhhigE.png',
  'Roronoa Zoro':'https://s4.anilist.co/file/anilistcdn/character/large/b62-S7oAeA9WInjV.png',
  'Monkey D. Luffy':'https://s4.anilist.co/file/anilistcdn/character/large/b40-MNypXsxSRb1R.png',
  'Naruto Uzumaki':'https://s4.anilist.co/file/anilistcdn/character/large/b17-phjcWCkRuIhu.png',
  'Son Goku':'https://s4.anilist.co/file/anilistcdn/character/large/246-wsRRr6z1kii8.png',
  'Saitama':'https://s4.anilist.co/file/anilistcdn/character/large/b73935-ON5d0mAcrItd.jpg',
};
const poolNames = names.slice(0, 60);   // exact quota shares on 60
const rows = poolNames.map(([name, series], i) => {
  const stats = {
    strength: 28 + (i * 17) % 68, speed: 25 + (i * 23) % 71, abilities: 24 + (i * 29) % 72,
    iq: 26 + (i * 31) % 68, durability: 27 + (i * 19) % 69,
  };
  const total = Object.values(stats).reduce((a, b) => a + b, 0);
  const popularity_percentile = +(100 * (1 - i / names.length)).toFixed(2);
  const power_score = +(total / 5).toFixed(2), significance_score = +(30 + (i * 7) % 65).toFixed(2);
  const rarity_score = +(0.4 * popularity_percentile + 0.35 * power_score + 0.25 * significance_score).toFixed(2);
  const rarity = null;   // assigned below on the FULL pool (never from a 6-row partial pool; B32)
  return { id: 'seed:' + (1000 + i), slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name, series, form: null,
    stats, total, average: +(total / 5).toFixed(4), rarity, rarity_score, popularity_percentile, power_score, significance_score,
    image_url: realImages[name] ?? null, evaluation_status: 'seed', evaluation_version: 'ruleset-v1.0', ruleset_version: 'ruleset-v1.0',
    needs_human_review: 1, not_official: true, not_canon_verified: true, not_external_llm_verified: true,
    source: 'bot-owned-curated-seed', provenance: 'seeds/characters.json', nsfw_source: 0, frozen: 1 };
});
// rarity assigned on the FULL pool, highest rarity_score first, with exact quota shares (35/30/20/10/4/1)
const plan = [['MYTHICAL', 1], ['LEGENDARY', 2], ['EPIC', 6], ['RARE', 12], ['UNCOMMON', 18], ['COMMON', 63 - 39]];
const plan60 = plan.map(([t, n]) => [t, t === 'COMMON' ? 60 - 39 : n]);
const ranked = rows.slice().sort((a, b) => b.rarity_score - a.rarity_score);
let pos = 0; for (const [tier, n] of plan60) for (let j = 0; j < n && pos < ranked.length; j++, pos++) ranked[pos].rarity = tier;

const seeds = { version: 1, ruleset_version: 'ruleset-v1.0', generated_at: new Date().toISOString(),
  note: 'Bot-owned provisional seed pool. NOT official Roblox data; not canon-verified; not LLM-verified; needs human review. Replace with evaluated records when an LLM/key and anchors are available.', rows };
writeFileSync(new URL('../seeds/characters.json', import.meta.url), JSON.stringify(seeds, null, 2));
console.log('seeds', rows.length, 'tiers', Object.fromEntries(['COMMON','UNCOMMON','RARE','EPIC','LEGENDARY','MYTHICAL'].map(t => [t, rows.filter(r => r.rarity === t).length])));

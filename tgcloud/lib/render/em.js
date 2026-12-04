/* Premium (custom) emoji system — merged: Robin's music constants + Pi's
 * UI emoji library (bot/emojis.py port).
 *
 * LIVE-VERIFIED against this bot (@RobinProxbot): every (id, glyph) pair
 * below was sent successfully in <tg-emoji> HTML. The rule Telegram
 * enforces: the tag's inner text MUST be an actual emoji character
 * (anything else → 400 ENTITY_TEXT_INVALID); custom-emoji ids from the
 * shared public set are accessible to this bot (400 DOCUMENT_INVALID was
 * refuted — the earlier failure was the inner-text issue).
 *
 * ⚠ IDs MUST be QUOTED string literals: a 19-digit number literal
 *   (`ce(6237983167538535056, …)`) silently rounds at parse time (float64
 *   holds <17 significant digits → …8535056 became …8535000) and Telegram
 *   then rejects the tag with 400 DOCUMENT_INVALID. The Python probes used
 *   strings, so they passed while the JS constants were emitting rounded
 *   ids — always probe the exact string the code emits.
 *
 * - Music constants (NP_*, Q_*, AQ_*, PAUSE/RESUME/… ) keep their
 *   historical names — ~8 importing modules depend on them. They are
 *   <tg-emoji> HTML strings; msg.js auto-promotes any payload containing
 *   them to parse_mode HTML.
 * - E.* constants are <tg-emoji> HTML strings (random pick per category
 *   at module load, like the Python import-time evaluation); EID.* are raw
 *   custom-emoji ids for button icon_custom_emoji_id fields. MUSIC_EID is
 *   the same idea for the music/transport buttons.
 * - plain() strips markup for payloads with NO parse_mode (callback
 *   toasts, logs, filenames) — never let a raw <tg-emoji> tag reach an
 *   answerCallbackQuery text.
 */

export function customEmoji(emojiChar, customEmojiId) {
  if (!customEmojiId) return emojiChar;
  return `<tg-emoji emoji-id="${customEmojiId}">${emojiChar}</tg-emoji>`;
}

/** ce(id, glyph) — call-site parity with the Python source's (id, fallback). */
export function ce(emojiId, fallback) {
  return customEmoji(fallback, emojiId);
}

const _TG_EMOJI_RE = /<tg-emoji[^>]*>(.*?)<\/tg-emoji>/gis;
const _A_LINK_RE = /<a[^>]*>(.*?)<\/a>/gis;
const _TAG_RE = /<\/?(?:b|i|u|s|code|pre|strong|em|mark|span|tg-spoiler|blockquote)>/gi;

function decodeEntities(s) {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

/** Strip HTML to a plain-text body — no tags AND no emoji (the premium-only
 * rule holds on the fallback rung too: a plain retry must never show literal
 * glyphs). Tidy the ASCII-space gaps the removed emoji leave behind (grid
 * alignment uses NBSP, which is untouched). */
export function plain(value) {
  let text = String(value ?? '');
  text = text.replace(_TG_EMOJI_RE, '');
  text = text.replace(_A_LINK_RE, '$1');
  text = text.replace(_TAG_RE, '');
  text = decodeEntities(text);
  return text.replace(/ {2,}/g, ' ').replace(/^ /gm, '');
}

/* ══════════════════════════════════════════════════════════════════════
 * MUSIC / PLAYBACK (Python robin emojis.py constants — ids live-verified)
 * ══════════════════════════════════════════════════════════════════════ */

/* ── NOW PLAYING (play command) ── */
export const NP_HEADER = ce('6237594331264326688', '🦋'); // 🦋
export const NP_COIN = ce('5326049597850666251', '🪙'); // 🪙
export const NP_STORE = ce('5193035865147849172', '🏪'); // 🏪
export const NP_POWER = ce('6161414534989877573', '⚡'); // ⚡

/* ── CURRENT QUEUE ── */
export const Q_COIN = ce('5326049597850666251', '🪙'); // 🪙
export const Q_NUM = ce('5798659067433980717', '1️⃣'); // 1️⃣
export const Q_CLOCK = ce('5316591603123502631', '⏰'); // ⏰
export const Q_GLOBE = ce('5447410659077661506', '🌐'); // 🌐

/* ── ADDED TO QUEUE ── */
export const AQ_HEADER = ce('6161309428550210746', '🤩'); // 🤩
export const AQ_MUSIC = ce('5936159219894980778', '🥲'); // 🥲
export const AQ_STAR = ce('5438496463044752972', '⭐️'); // ⭐️
export const AQ_POS = ce('5794182096603847292', '1⃣'); // 1⃣
export const AQ_POWER = ce('6161414534989877573', '⚡'); // ⚡

/* ── AUTOPLAY ── */
export const AP_HEADER = ce('6163515645875982758', '🤩'); // 🤩
export const AP_PLUS = ce('6237533282599180408', '➕'); // ➕
export const AP_ARROW = ce('6237517490004432660', '➡️'); // ➡️

/* ── CONTROLS ── */
export const PAUSE = ce('6161309428550210746', '⏸'); // ⏸
export const RESUME = ce('6160983904388911924', '▶️'); // ▶️
export const SKIP = ce('6161414534989877573', '⏭'); // ⏭
export const STOP = ce('6163515645875982758', '⏹'); // ⏹
export const SEEK = ce('6188280616283279847', '⏩'); // ⏩
export const LOOP = ce('6188214332053000986', '🔁'); // 🔁

/* ── ERRORS / STATUS ── */
export const ERROR = ce('5326049597850666251', '❌'); // ❌
export const LOADING = ce('6161414534989877573', '⚡'); // ⚡
export const AUTH = ce('6188280616283279847', '🔒'); // 🔒
export const PLAYLIST = ce('5326049597850666251', '📁'); // 📁
export const VIDEO = ce('5951630791606802926', '📹'); // 📹

/* ── PLAYLIST COMMANDS ── */
export const MUSIC = ce('5936159219894980778', '🎵'); // 🎵
export const NOW_PLAYING = ce('6237594331264326688', '🎧'); // 🎧
export const QUEUE = ce('5798659067433980717', '📜'); // 📜
export const POWERED = ce('6161414534989877573', '⚡'); // ⚡

/* ── USER (requester lines; shared-set id, live-verified) ── */
export const USER = customEmoji('👤', '5904630315946611415'); // 👤

/** Raw ids for transport/NP-card button icons (icon_custom_emoji_id). */
export const MUSIC_EID = {
  NOW_PLAYING: '6237594331264326688', // 🎧
  PAUSE: '6161309428550210746', // ⏸
  RESUME: '6160983904388911924', // ▶️
  SKIP: '6161414534989877573', // ⏭
  STOP: '6163515645875982758', // ⏹
  LOOP: '6188214332053000986', // 🔁
  ERROR: '5326049597850666251', // ❌
  PLUS: '6237533282599180408', // ➕
  PLAYLIST: '5326049597850666251', // 📁
  MUSIC: '5936159219894980778', // 🎵
  QUEUE: '5798659067433980717', // 📜
  CLOCK: '5316591603123502631', // ⏰
  GLOBE: '5447410659077661506', // 🌐
  USER: '5904630315946611415', // 👤
};

/* ══════════════════════════════════════════════════════════════════════
 * UI EMOJI LIBRARY (Pi bot/emojis.py port — categories + random pick)
 * ══════════════════════════════════════════════════════════════════════ */

export const EMOJI_MAP = {
  crown: [['👑', '5805553606635559688']],
  admin: [
    ['⚡', '5042334757040423886'],
    ['👑', '5805553606635559688'],
    ['💼', '5420405566872788904'],
  ],

  success: [
    ['✅', '6325687241536440125'],
    ['✔️', '5039844895779455925'],
    ['👍', '6055188418822937956'],
  ],
  check: [
    ['✅', '6325687241536440125'],
    ['✔️', '5039844895779455925'],
  ],

  error: [['❌', '5040042498634810056']],
  cross: [['❌', '5040042498634810056']],
  disapprove: [['👎', '5121063440311386962']],

  warning: [
    ['❗', '5040034664614462519'],
    ['‼️', '5084772285215147326'],
  ],
  alert: [
    ['❗', '5040034664614462519'],
    ['‼️', '5084772285215147326'],
    ['📣', '6097973409851906183'],
  ],

  mute: [['🔈', '6098245027878672529']],
  ban: [
    ['❌', '5040042498634810056'],
    ['‼️', '5084772285215147326'],
  ],
  unban: [
    ['✅', '6325687241536440125'],
    ['✔️', '5039844895779455925'],
  ],
  kick: [['⚡', '5042334757040423886']],
  warn: [
    ['‼️', '5084772285215147326'],
    ['❗', '5040034664614462519'],
  ],

  watch: [['👀', '5039623284056917259']],
  eyes: [['👀', '5039623284056917259']],

  info: [
    ['💭', '5904248647972820334'],
    ['🌐', '5042186567783809934'],
  ],
  settings: [
    ['📁', '5805506958995758422'],
    ['💼', '5420405566872788904'],
  ],
  folder: [['📁', '5805506958995758422']],

  time: [['⏰', '4904882772637648609']],
  clock: [['⏰', '4904882772637648609']],

  new: [['🆕', '4918438965029110683']],
  fresh: [
    ['🆕', '4918438965029110683'],
    ['✨', '5890925363067886150'],
  ],

  level: [
    ['🔥', '5039644681583985437'],
    ['⭐', '5310224206732996002'],
    ['⭐', '5258039825805624495'],
  ],
  star: [
    ['⭐', '5310224206732996002'],
    ['⭐', '5258039825805624495'],
  ],
  fire: [['🔥', '5039644681583985437']],
  medal_1: [['⭐', '5310224206732996002']],
  medal_2: [['⭐', '5258039825805624495']],
  medal_3: [['✨', '5890925363067886150']],

  user: [['👤', '5904630315946611415']],
  person: [['👤', '5904630315946611415']],

  welcome: [
    ['👋', '5422529445380532104'],
    ['✨', '5890925363067886150'],
  ],
  wave: [['👋', '5422529445380532104']],
  goodbye: [
    ['✈️', '5217890643321300022'],
    ['👋', '5422529445380532104'],
  ],

  travel: [['✈️', '5217890643321300022']],
  forward: [['✈️', '5217890643321300022']],

  web: [['🌐', '5042186567783809934']],
  globe: [['🌐', '5042186567783809934']],

  bookmark: [['🔖', '5039826874096681939']],
  save: [['🔖', '5039826874096681939']],

  location: [['📍', '5104989658350093220']],
  pin: [['📍', '5104989658350093220']],

  guitar: [['🎸', '5001534655082529641']],
  music: [['🎸', '5001534655082529641']],

  add: [['➕', '5039891861246838069']],
  plus: [['➕', '5039891861246838069']],

  circle: [['⭕', '5084572732444640127']],
  priority: [['⭕', '5084572732444640127']],

  heart: [['🩵', '4902715076873553054']],

  number_1: [['1⃣', '5794164805065514131']],

  sparkle: [['✨', '5890925363067886150']],

  announce: [['📣', '6097973409851906183']],
  speaker: [['🔈', '6098245027878672529']],
};

export function getEmojiFromCategory(category) {
  const list = EMOJI_MAP[category];
  if (list && list.length) {
    return list[Math.floor(Math.random() * list.length)];
  }
  return ['✨', '5890925363067886150'];
}

export function getEmoji(category) {
  if (category) {
    const [glyph, id] = getEmojiFromCategory(category);
    return customEmoji(glyph, id);
  }
  const cats = Object.keys(EMOJI_MAP);
  const cat = cats[Math.floor(Math.random() * cats.length)];
  const [glyph, id] = getEmojiFromCategory(cat);
  return customEmoji(glyph, id);
}

export function getEmojiText(category) {
  if (category) return getEmojiFromCategory(category)[0];
  const cats = Object.keys(EMOJI_MAP);
  const cat = cats[Math.floor(Math.random() * cats.length)];
  return getEmojiFromCategory(cat)[0];
}

export const E = {
  CROWN: getEmoji('crown'),
  FIRE: getEmoji('fire'),
  STAR: getEmoji('star'),
  SPARKLE: getEmoji('sparkle'),
  HEART: getEmoji('heart'),
  CHECK: getEmoji('check'),
  CROSS: getEmoji('cross'),
  DISAPPROVE: getEmoji('disapprove'),
  LOCK: customEmoji('🔒', '5296369303661067030'), // 🔒 (live-verified)
  ADMIN: getEmoji('admin'),
  USER: getEmoji('user'),
  SUCCESS: getEmoji('success'),
  WARNING: getEmoji('warning'),
  ALERT: getEmoji('alert'),
  INFO: getEmoji('info'),
  ERROR: getEmoji('error'),
  MUTE: getEmoji('mute'),
  BAN: getEmoji('ban'),
  UNBAN: getEmoji('unban'),
  KICK: getEmoji('kick'),
  WARN: getEmoji('warn'),
  WATCH: getEmoji('watch'),
  EYES: getEmoji('watch'),
  TIME: getEmoji('time'),
  CLOCK: getEmoji('clock'),
  NEW: getEmoji('new'),
  FRESH: getEmoji('new'),
  LEVEL: getEmoji('level'),
  MEDAL_1: getEmoji('medal_1'),
  MEDAL_2: getEmoji('medal_2'),
  MEDAL_3: getEmoji('medal_3'),
  WELCOME: getEmoji('welcome'),
  WAVE: getEmoji('wave'),
  GOODBYE: getEmoji('goodbye'),
  TRAVEL: getEmoji('travel'),
  FORWARD: getEmoji('travel'),
  WEB: getEmoji('web'),
  GLOBE: getEmoji('web'),
  BOOKMARK: getEmoji('bookmark'),
  SAVE: getEmoji('bookmark'),
  LOCATION: getEmoji('location'),
  PIN: getEmoji('location'),
  SETTINGS: getEmoji('settings'),
  FOLDER: getEmoji('folder'), // deterministic 📁 (the help-menu tree headers)
  ADD: getEmoji('add'),
  PLUS: getEmoji('add'),
  CIRCLE: getEmoji('circle'),
  ANNOUNCE: getEmoji('announce'),
  SPEAKER: getEmoji('announce'),
  NUMBER_1: customEmoji('1⃣', '5794164805065514131'), // 1⃣
  GUITAR: customEmoji('🎸', '5001534655082529641'), // 🎸
  BULLET: '━━━━━━━━━━━━━━',
  ARROW: customEmoji('✈️', '5217890643321300022'), // ✈️

  // premium "skip / next" (used by UI.TARGET + UI.SKIP); keycap uses EID.SKIP on buttons
  SKIP: customEmoji('⏭', '6161414534989877573'),
  // ── BUILD / GAME premium constants (owner pack; ids live-verified via
  //    <tg-emoji> probes + InlineKeyboardButton.icon_custom_emoji_id) ──
  SWORD: customEmoji('⚔️', '5918013330961735107'), // battle / build title / VS
  TROPHY: customEmoji('🏆', '5915718748978814340'), // wins / leaderboard
  COIN: customEmoji('💰', '5915882305628416528'), // credits / rewards
  CHART: customEmoji('⭐', '5915719788360901158'), // scores / ratings / leaderboard
  ANIME: customEmoji('📹', '5951630791606802926'), // anime labels
  ROCKET: customEmoji('🚀', '5917935536219103066'), // turn / pick / next energy
  REFRESH: customEmoji('✨', '5915945987108511688'), // refresh / new options (sparkle)
  DRAFT: customEmoji('✨', '5890925363067886150'), // draft flavor
  BOLT: customEmoji('⚡', '5852666434345248654'), // speed / power / abilities
  AI: customEmoji('💭', '5904248647972820334'), // AI / judging
  TREND: customEmoji('🔥', '5917806450977023726'), // win-rate momentum
  SPEED: customEmoji('⚡', '5852666434345248654'), // speed
  GEM: customEmoji('💎', '5917887935096561123'), // gem
};

/** Keycap custom-emoji ids (slot / list numbers, verified via <tg-emoji> probe). */
export const KEYCAP_EMOJI_IDS = {
  0: '5915895920674742004',
  1: '5918186658661932480',
  2: '5917981200311393413',
  3: '5915526995868917590',
  4: '5915985294649205722',
  5: '5917771696101665324',
  6: '5918205543633133945',
  7: '5918094660462451785',
  8: '5915895332264222449',
  9: '5917824442595025576',
};

/** Premium <tg-emoji> tag for a 0-9 keycap (HTML messages only). */
export function keycapTag(n) {
  const id = KEYCAP_EMOJI_IDS[Number(n)];
  const glyph = `${n}️⃣`;
  return id ? `<tg-emoji emoji-id="${id}">${glyph}</tg-emoji>` : customEmoji(glyph, '');
}

/** Raw ids for button icon_custom_emoji_id fields. */
export const EID = {
  CROWN: '5805553606635559688',
  FIRE: '5039644681583985437',
  ARROW: '5217890643321300022', // ✈️ (help-menu BACK button)
  STAR: '5310224206732996002',
  SPARKLE: '5890925363067886150',
  HEART: '4902715076873553054',
  CHECK: '6325687241536440125',
  CROSS: '5040042498634810056',
  DISAPPROVE: '5121063440311386962',
  LOCK: '5296369303661067030',
  ADMIN: '5042334757040423886',
  USER: '5904630315946611415',
  SUCCESS: '6325687241536440125',
  WARNING: '5040034664614462519',
  ALERT: '6097973409851906183',
  INFO: '5904248647972820334',
  ERROR: '5040042498634810056',
  MUTE: '6098245027878672529',
  BAN: '5040042498634810056',
  UNBAN: '6325687241536440125',
  KICK: '5042334757040423886',
  WARN: '5084772285215147326',
  WATCH: '5039623284056917259',
  EYES: '5039623284056917259',
  TIME: '4904882772637648609',
  CLOCK: '4904882772637648609',
  NEW: '4918438965029110683',
  FRESH: '4918438965029110683',
  LEVEL: '5039644681583985437',
  MEDAL_1: '5310224206732996002',
  MEDAL_2: '5258039825805624495',
  MEDAL_3: '5890925363067886150',
  WELCOME: '5422529445380532104',
  WAVE: '5422529445380532104',
  GOODBYE: '5217890643321300022',
  TRAVEL: '5217890643321300022',
  FORWARD: '5217890643321300022',
  WEB: '5042186567783809934',
  GLOBE: '5042186567783809934',
  BOOKMARK: '5039826874096681939',
  SAVE: '5039826874096681939',
  LOCATION: '5104989658350093220',
  PIN: '5104989658350093220',
  SETTINGS: '5805506958995758422',
  FOLDER: '5805506958995758422',
  ADD: '5039891861246838069',
  PLUS: '5039891861246838069',
  CIRCLE: '5084572732444640127',
  ANNOUNCE: '6097973409851906183',
  SPEAKER: '6097973409851906183',
  NUMBER_1: '5794164805065514131',
  GUITAR: '5001534655082529641',
  SWORD: '5918013330961735107',
  TROPHY: '5915718748978814340',
  COIN: '5915882305628416528',
  CHART: '5915719788360901158',
  ANIME: '5951630791606802926',
  ROCKET: '5917935536219103066',
  REFRESH: '5915945987108511688', // ✨ (verified custom-emoji id; was invalid 6188214333053000986)
  DRAFT: '5890925363067886150',
  BOLT: '5852666434345248654',
  AI: '5904248647972820334',
  TREND: '5917806450977023726',
  SKIP: '6161414534989877573',
  CIRCLE: '5084572732444640127',
};

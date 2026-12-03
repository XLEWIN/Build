// PHASE 4 suites: Telegram I/O error classes (suite 9) + handlers/auth/rate-limit (suite 10).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { __setApiErrors, __getApiCalls, __resetApi } from './harness/sdk-shim.mjs';
import { STATS } from '../tgcloud/lib/engine/constants.js';

const cases = [
  [{ code: 400, description: 'Bad Request: message is not modified' }, 'not_modified'],
  [{ code: 400, description: 'Bad Request: message to edit not found' }, 'resend'],
  [{ code: 400, description: 'Bad Request: wrong file identifier' }, 'text_fallback'],
  [{ code: 400, description: 'Bad Request: can\'t parse entities' }, 'strip_entities'],
  [{ code: 403, description: 'Forbidden: bot was kicked from the group chat' }, 'no_contest'],
  [{ code: 429, description: 'Too Many Requests: retry after 7', retryAfter: 7 }, 'retry_later'],
];

for (let i = 0; i < cases.length; i++) {
  const [err, expected] = cases[i];
  test(`tgSafe class ${i}: ${expected}`, async () => {
    const { tgSafe } = await import('../tgcloud/lib/tg.js');
    __resetApi(); __setApiErrors([err]);
    const r = await tgSafe('editMessageText', { chat_id: 1, text: 'x' }, { chatId: 1 });
    if (expected === 'not_modified') assert.equal(r.ok && r.ignore, true, JSON.stringify(r));
    else assert.equal(r.recovery, expected, JSON.stringify(r));
  });
}

test('caption: <=900, HTML escaped after truncation, names clipped to 18, no raw tags', async () => {
  const { caption } = await import('../tgcloud/lib/render/statePanel.js');
  const card = (name) => ({ id: 'c', name, rarity: '<RARE&"', stats: { strength: 90, speed: 80, abilities: 70, iq: 60, durability: 50 } });
  const s = { chat: { id: 1 }, turn: { active: 0, card: card('<b>X&"</b>'), selected: null, deadline: 1000 },
    players: [{ id: 1, name: '<A&">xxxxxxxxxxxxxxxxxxxxxxxx', kind: 'human', passes: 1, build: {} },
              { id: 2, name: 'B<&">', kind: 'human', passes: 2, build: {} }], confirmResign: null };
  const out = caption(s);
  assert.ok(out.length <= 900, out.length);
  assert.ok(out.includes('&lt;') && out.includes('&amp;') && out.includes('&quot;'));
  assert.ok(!out.includes('<b>'));
  assert.ok(!out.includes('xxxxxxxxxxxxxxxxxxxxxxxx'));   // clipped to 18
});

test('auth: CLI/implicit allowed; numeric ADMIN_IDS only; MiniApp outsider refused (B28)', async () => {
  const { requireAdmin, ADMIN_IDS } = await import('../tgcloud/lib/auth.js');
  assert.ok(ADMIN_IDS.every(n => Number.isInteger(n)));
  assert.equal(requireAdmin({}).ok, true);                       // CLI token holder
  assert.equal(requireAdmin({ cli: true }).ok, true);
  assert.equal(requireAdmin({ initData: { user: { id: 999999 } } }).ok, false);
  assert.equal(requireAdmin({ initData: { user: { id: ADMIN_IDS[0] } } }).ok, true);
});

test('commands: /build and /build@Bot recognized; group plain text ignored; reply validation', async () => {
  const { isBuildCommand, isEligibleReply } = await import('../tgcloud/lib/auth.js');
  assert.equal(isBuildCommand('/build'), true);
  assert.equal(isBuildCommand('/build@BuildAnimeBot'), true);
  assert.equal(isBuildCommand('hello group'), false);
  assert.equal(isEligibleReply({ from: { id: 2, is_bot: false } }, { id: 1, is_bot: false }, {}), true);
  assert.equal(isEligibleReply({ from: { id: 1, is_bot: false } }, { id: 1, is_bot: false }, {}), false); // self
  assert.equal(isEligibleReply({ from: { id: 2, is_bot: true } }, { id: 1, is_bot: false }, {}), false);  // bot
  assert.equal(isEligibleReply({ from: { id: 2, is_bot: false }, sender_chat: {} }, { id: 1, is_bot: false }, {}), false); // anon admin
});

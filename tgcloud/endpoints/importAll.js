// `npx tgcloud run endpoints/importAll '{ "mode":"characters","startPage":1,"pages":4 }'`.
// Admin-style import. Exposed only to verified Mini App calls (initData 401); no Mini App here. Keep chunked.
import importAll from '../lib/import-all.js';
import { requireAdmin } from '../lib/auth.js';
export default async function (input = {}, ctx = {}) {
  const _auth = requireAdmin(ctx); if (!_auth.ok) return { ok: false, reason: 'not_admin' }; return await importAll(input || {}); }

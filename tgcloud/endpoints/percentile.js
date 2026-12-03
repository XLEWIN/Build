// `npx tgcloud run endpoints/percentile '{}'` — recompute percentile across full pool.
import { percentile } from '../lib/import-all.js';
import { requireAdmin } from '../lib/auth.js';
export default async function (input = {}, ctx = {}) {
  const _auth = requireAdmin(ctx); if (!_auth.ok) return { ok: false, reason: 'not_admin' }; return await percentile(); }

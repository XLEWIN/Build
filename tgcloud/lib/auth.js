// PHASE 4 — endpoint admin allow-list (B28) + pure command/eligibility helpers (no secrets; numeric ids only).
export const ADMIN_IDS = [8953843780];

export function requireAdmin(ctx = {}) {
  // Only the platform can supply verified initData. Manual `tgcloud run` (CLI token holder) has no initData.
  if (!ctx?.initData) return { ok: true, source: 'cli' };
  const id = ctx.initData.user?.id;
  if (id != null && ADMIN_IDS.includes(id)) return { ok: true, source: 'initData', id };
  return { ok: false, reason: 'not_admin' };
}

export function isBuildCommand(text) {
  const f = String(text || '').trim().split(/\s+/)[0].toLowerCase();
  return f === '/build' || f.startsWith('/build@');
}

export function isEligibleReply(rt, u, message = {}) {
  return !!(rt && rt.from && u && !rt.from.is_bot && rt.from.id !== u.id &&
    !message.sender_chat && !rt.sender_chat && !rt.is_automatic_forward);
}

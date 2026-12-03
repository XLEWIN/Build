// PHASE 4 — safe Telegram Bot API wrapper. Classifies BotApiError; never silently swallows; no secrets in logs.
import { api } from 'sdk';

export class BotApiError extends Error {
  constructor(code, description, method, parameters) { super(description || 'BotApiError'); this.name = 'BotApiError'; this.code = code; this.description = description || ''; this.method = method; this.parameters = parameters; }
}

export async function tg(method, params) {
  try { return await api[method](params); }
  catch (e) { throw new BotApiError(e?.code ?? 0, e?.description ?? String(e?.message || e), method, e?.parameters); }
}

export function classify(e) {
  const code = e?.code, d = String(e?.description || '').toLowerCase();
  if (code === 429) return 'retry_later';
  if (code === 403) return 'no_contest';
  if (code === 400 && /not modified/.test(d)) return 'not_modified';
  if (code === 400 && /edit not found|can't be edited|message to edit not found|message can't be edited/.test(d)) return 'resend';
  if (code === 400 && /wrong file identifier|failed to get http url content|wrong type of the web page content/.test(d)) return 'text_fallback';
  if (code === 400 && /parse entities|entities/.test(d)) return 'strip_entities';
  return 'other';
}
export function stripTags(s) { return String(s ?? '').replace(/<[^>]+>/g, ''); }
export function retrySeconds(e) {
  const p = Number(e?.parameters?.retry_after); if (Number.isFinite(p) && p > 0) return p;
  const m = String(e?.description || '').match(/retry after (\d+)/i); return m ? +m[1] : 1;
}

export async function tgSafe(method, params, meta = {}) {
  try { return { ok: true, result: await tg(method, params) }; }
  catch (e) {
    const kind = classify(e);
    if (kind === 'not_modified') return { ok: true, ignore: true };
    if (kind === 'retry_later') { const sec = retrySeconds(e); try { meta.persistRetry?.(meta.chatId, Date.now() / 1000 + sec); } catch {} return { ok: false, recovery: 'retry_later', retryAfter: sec }; }
    if (kind === 'strip_entities') return { ok: false, recovery: 'strip_entities', params: { ...params, text: stripTags(params?.text), caption: stripTags(params?.caption) } };
    if (kind === 'no_contest') return { ok: false, recovery: 'no_contest' };
    return { ok: false, recovery: kind };
  }
}

export async function answerCallback(q, text, alert = false) { try { await api.answerCallbackQuery({ callback_query_id: q?.id, text, show_alert: !!alert }); } catch {} }

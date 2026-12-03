// Phase-0+ harness: map `sdk`/`sdk/db` to node:sqlite; fake `api` with injectable BotApiError classes.
import { DatabaseSync } from 'node:sqlite';

export function makeSql() {
  function sql(strings, ...vals) {
    const params = []; let text = '';
    for (let i = 0; i < strings.length; i++) {
      text += strings[i];
      if (i < vals.length) {
        const v = vals[i];
        if (v && typeof v === 'object' && '__raw' in v) text += v.__raw;
        else if (v && typeof v === 'object' && 'sql' in v) { text += v.sql; params.push(...(v.params || [])); }
        else if (v && typeof v === 'object' && 'text' in v) { text += v.text; params.push(...(v.params || [])); }
        else { text += '?'; params.push(v === undefined ? null : v); }
      }
    }
    return { sql: text, params };
  }
  sql.raw = (s) => ({ __raw: String(s) });
  return sql;
}
export const sql = makeSql();

const BANNED = /^\s*(BEGIN|COMMIT|ROLLBACK)\b/i;
export function wrapDb(conn) {
  const prep = (q) => typeof q === 'string' ? { sql: q, params: [] } : q;
  return {
    raw: conn,
    async run(query, params2) { const { sql: s, params } = prep(query); const p = params2 || params; if (BANNED.test(s)) throw Object.assign(new Error('not authorized'), { code: 400, description: 'not authorized' }); const r = conn.prepare(s).run(...p); return { rowsAffected: r.changes, lastInsertRowid: Number(r.lastInsertRowid), rows: [] }; },
    async get(query, params2) { const { sql: s, params } = prep(query); return conn.prepare(s).get(...(params2 || params)) ?? null; },
    async all(query, params2) { const { sql: s, params } = prep(query); return conn.prepare(s).all(...(params2 || params)); },
    async values(query, params2) { const { sql: s, params } = prep(query); return conn.prepare(s).all(...(params2 || params)).map(o => Object.values(o)); },
  };
}
export function memDb() { const c = new DatabaseSync(':memory:'); c.exec('PRAGMA foreign_keys=OFF;'); return wrapDb(c); }

// --- fake sdk.api ---
let errors = [], calls = [];
export function __setApiErrors(list) { errors = list.slice(); }
export function __getApiCalls() { return calls; }
export function __resetApi() { errors = []; calls = []; }
export const api = new Proxy({}, { get: (_t, method) => async (params) => {
  calls.push({ method, params });
  const e = errors.shift();
  if (e) throw Object.assign(new Error(e.description || 'BotApiError'), { code: e.code, description: e.description, parameters: e.parameters });
  return { message_id: calls.length, chat: { id: params?.chat_id } };
} });

export const fetch = async () => { throw new Error('inject doFetch in tests'); };

// --- mutable sdk.db for handler tests ---
let currentDb = null;
export function __setDb(d) { currentDb = d; }
export const db = new Proxy({}, { get: (_t, k) => (...a) => {
  if (!currentDb) throw new Error('db not set');
  return currentDb[k](...a);
} });

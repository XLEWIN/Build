// Phase-0 test harness. Maps `sdk`/`sdk/db` to node:sqlite in-memory. sql tagged-template -> `?` + params.
// Mimics tgcloud: raw `sql`, `sql.raw`, async run/get/all/values `{rowsAffected,lastInsertRowid,rows}`, BAN explicit BEGIN/COMMIT/ROLLBACK ("not authorized"). Fake `api`.
import { DatabaseSync } from 'node:sqlite';

export function makeSql() {
  function sql(strings, ...vals) {
    const params = []; let text = '';
    for (let i = 0; i < strings.length; i++) {
      text += strings[i];
      if (i < vals.length) {
        const v = vals[i];
        if (v && typeof v === 'object' && '__raw' in v) text += v.__raw;                 // sql.raw
        else if (v && typeof v === 'object' && 'sql' in v) { text += v.sql; params.push(...(v.params || [])); }  // nested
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
    async run(query, params2) { const { sql: s, params } = prep(query); const p = params2 || params; if (BANNED.test(s)) throw new Error('not authorized'); const r = conn.prepare(s).run(...p); return { rowsAffected: r.changes, lastInsertRowid: Number(r.lastInsertRowid), rows: [] }; },
    async get(query, params2) { const { sql: s, params } = prep(query); return conn.prepare(s).get(...(params2 || params)) ?? null; },
    async all(query, params2) { const { sql: s, params } = prep(query); return conn.prepare(s).all(...(params2 || params)); },
    async values(query, params2) { const { sql: s, params } = prep(query); return conn.prepare(s).all(...(params2 || params)).map(o => Object.values(o)); },
  };
}

export function memDb() { const c = new DatabaseSync(':memory:'); c.exec('PRAGMA foreign_keys=OFF;'); return wrapDb(c); }

export function fakeApi() {
  const calls = [];
  return { calls, api: new Proxy({}, { get: (_t, method) => async (params) => { calls.push({ method, params }); return { message_id: calls.length, chat: { id: params?.chat_id } }; } }) };
}

// `node --import` registration
export async function register() {
  const { register: reg } = await import('node:module');
  // not strictly required if tests import shim explicitly
}

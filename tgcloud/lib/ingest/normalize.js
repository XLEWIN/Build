// PHASE 5 — identity resolution. Provider id first; NEVER name-only (B31). Forms stay separate rows.
export function identityKey(row = {}) {
  if (row.anilist_id != null) return `anilist:${row.anilist_id}`;
  if (row.mal_id != null) return `mal:${row.mal_id}`;
  if (row.kitsu_id != null) return `kitsu:${row.kitsu_id}`;
  return null;   // name+series alone is NOT an identity key
}
export function canonicalId(row = {}) { const k = identityKey(row); return k ? `char:${k}${row.form ? ':' + row.form : ''}` : null; }

export function mergeIdentity(old = {}, incoming = {}) {
  const out = { ...old };
  for (const k of Object.keys(incoming)) {
    const v = incoming[k];
    if (v !== null && v !== undefined && v !== '') out[k] = v;
  }
  return out;   // all mutable fields refreshed; identity fields preserved
}

export function normName(s) { return String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim(); }

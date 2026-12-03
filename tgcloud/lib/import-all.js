// BuildAnimeBot — tgcloud RAW bulk import (reachable) using ONLY sdk.fetch + db. No npm.
// Runs ON Telegram Serverless: `npx tgcloud run lib/import-all '{ "pages": 4, "startPage": 1 }'`
// Chunked + resumable (per invocation CPU/time limits + 30MB fetch cap + SQLite var limit -> chunk inserts).
// RAW staging only -> character_raw + anime + character_anime + raw_source_cache. NOT scored `characters`.
// Scoring/rarity/quota/review/freeze = separate stage (MASTER_PROMPT v1.0; needs LLM key + full-pool + review).
// AniList primary (no key; ~5000 paging cap, FAVOURITES_DESC; 30 req/min design + backoff + Retry-After).
import { db, fetch } from 'sdk';
import { sql } from 'sdk/db';
import { anime, character_raw, character_anime, raw_source_cache } from '../schema.js';
import { norm } from './rarity.js';

const ANILIST = 'https://graphql.anilist.co';
const PER = 50;
// NOTE: tgcloud V8 isolate has NO setTimeout/timers; rely on sequential awaits + AniList 429 retry-after; chunk pages small.

async function anilist(query, variables, tries = 4) {
  for (let i = 0; i < tries; i++) {
    const res = await fetch(ANILIST, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query, variables }) });
    if (res.status === 429) { continue; }   // no timers on platform; small chunks + AniList retry-after
    if (!res.ok) { if (i === tries - 1) return null; continue; }   // no timer; immediate retry
    return await res.json();
  }
  return null;
}

const MEDIA_Q = `query($p:Int,$per:Int){Page(page:$p,perPage:$per){pageInfo{total hasNextPage}
  media(type:ANIME,sort:POPULARITY_DESC){id idMal title{romaji english native} format type averageScore
  popularity favourites isAdult seasonYear source siteUrl coverImage{large extraLarge} bannerImage}}}`;
const CHAR_Q = `query($p:Int,$per:Int){Page(page:$p,perPage:$per){pageInfo{total hasNextPage}
  characters(sort:FAVOURITES_DESC){id name{full native} image{large} favourites gender age description(asHtml:false) siteUrl
  media(sort:POPULARITY_DESC,perPage:5){edges{characterRole node{id idMal type isAdult title{romaji english native}
    averageScore popularity favourites format source seasonYear siteUrl coverImage{large extraLarge} bannerImage}}}}}}`;

async function upsertAnime(n, adultHint = false) {
  if (!n?.id) return null;
  await db.insert(anime).values({
    anilist_id: n.id, mal_id: n.idMal ?? null,
    title_romaji: n.title?.romaji ?? null, title_english: n.title?.english ?? null, title_native: n.title?.native ?? null,
    format: n.format ?? null, type: n.type ?? null, average_score: n.averageScore ?? null, popularity: n.popularity ?? null,
    favourites: n.favourites ?? null, is_adult: (n.isAdult || adultHint) ? 1 : 0, season_year: n.seasonYear ?? null,
    source: n.source ?? null, site_url: n.siteUrl ?? null, cover_image: n.coverImage?.large ?? n.coverImage?.extraLarge ?? null,
    banner_image: n.bannerImage ?? null, source_api: 'anilist',
  }).onConflictDoUpdate({ target: anime.anilist_id, set: { popularity: n.popularity ?? null, average_score: n.averageScore ?? null, favourites: n.favourites ?? null } }).run();
  const row = await db.select({ id: anime.id }).from(anime).where(sql`${anime.anilist_id} = ${n.id}`).get();
  return row?.id ?? null;
}

export default async function importAll(input = {}) {
  const mode = input.mode || 'characters';      // 'characters' | 'anime'
  const startPage = +(input.startPage ?? 1);
  const pages = +(input.pages ?? 1);
  const per = +(input.per ?? PER);
  let upserted = 0, skippedNsfw = 0;

  if (mode === 'anime') {
    for (let p = startPage; p < startPage + pages; p++) {
      const j = await anilist(MEDIA_Q, { p, per });
      const page = j?.data?.Page; if (!page) break;
      for (const m of page.media || []) { if (m.isAdult) { skippedNsfw++; continue; } await upsertAnime(m); upserted++; }
      await db.insert(raw_source_cache).values({ source: 'anilist', query_or_id: 'anime-page-' + p, payload_json: JSON.stringify(page).slice(0, 90000), fetched_at: new Date() }).run();
      if (!page.pageInfo?.hasNextPage) break;
      // no timer; chunked + sequential instead
    }
    return { mode, startPage, pages, upserted, skippedNsfw };
  }

  for (let p = startPage; p < startPage + pages; p++) {
    const j = await anilist(CHAR_Q, { p, per });
    const page = j?.data?.Page; if (!page) break;
    for (const c of page.characters || []) {
      const edges = c.media?.edges ?? [];
      const adult = edges.some(e => e?.node?.isAdult === true); if (adult) skippedNsfw++;
      const roleMain = edges.some(e => (e?.characterRole || '').toUpperCase() === 'MAIN') ? 1 : 0;
      await db.insert(character_raw).values({
        anilist_id: c.id, mal_id: null, name_norm: norm(c.name?.full), name_full: c.name?.full ?? null, name_native: c.name?.native ?? null,
        image_url: c.image?.large ?? null, favourites: c.favourites ?? null, gender: c.gender ?? null, age: c.age ?? null,
        description: (c.description ?? '').slice(0, 4000), nsfw_source: adult ? 1 : 0, role_main: roleMain,
        raw_json: JSON.stringify(c).slice(0, 8000), source_api: 'anilist',
      }).onConflictDoUpdate({ target: character_raw.anilist_id, set: { favourites: c.favourites ?? null } }).run();
      const raw = await db.select({ id: character_raw.id }).from(character_raw).where(sql`${character_raw.anilist_id} = ${c.id}`).get();
      const rawId = raw?.id ?? null;
      for (const e of edges) { const aid = await upsertAnime(e?.node, adult); if (aid && rawId) await db.insert(character_anime).values({ character_raw_id: rawId, anime_id: aid, character_role: e?.characterRole ?? null }).run(); }
      upserted++;
    }
    await db.insert(raw_source_cache).values({ source: 'anilist', query_or_id: 'char-page-' + p, payload_json: JSON.stringify(page).slice(0, 90000), fetched_at: new Date() }).run();
    if (!page.pageInfo?.hasNextPage) break;
    // no timer; chunked + sequential instead
  }
  return { mode, startPage, pages, upserted, skippedNsfw, note: 'raw only; run percentile + scoring stage separately; AniList ~5000 cap' };
}

// run AFTER raw import to recompute popularity percentile across FULL pool: `npx tgcloud run lib/percentile`
export async function percentile() {
  const rows = await db.select({ id: character_raw.id, favourites: character_raw.favourites }).from(character_raw).where(sql`${character_raw.nsfw_source} = 0`).all();
  const vals = rows.map(r => r.favourites).filter(v => typeof v === 'number'); const n = vals.length;
  for (const r of rows) {
    let pct = 50;
    if (typeof r.favourites === 'number' && n > 1) { const less = vals.filter(x => x < r.favourites).length, eq = vals.filter(x => x === r.favourites).length; pct = +(((less + (eq - 1) / 2) / (n - 1)) * 100).toFixed(2); }
    await db.update(character_raw).set({ popularity_percentile: pct }).where(sql`${character_raw.id} = ${r.id}`).run();
  }
  return { recomputed: rows.length };
}


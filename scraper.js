#!/usr/bin/env node
/**
 * AniList Character Scraper Agent
 * Pulls characters (most popular first) from AniList and saves:
 *   name, alternative names, image URL, anime, favourites count
 * No dependencies. Requires Node.js 18+ (built-in fetch).
 *
 * Usage:
 *   node scraper.js              -> top 10,000 characters (~4 min)
 *   PAGES=1000 node scraper.js   -> top 50,000 characters (~18 min)
 *   Crashed or stopped? Run again — it resumes automatically.
 */

const fs = require('fs');

const CFG = {
  api: 'https://graphql.anilist.co',
  perPage: 50,
  pages: Number(process.env.PAGES || 200),
  delay: Number(process.env.DELAY || 1000),
  rawFile: 'characters.raw.json',
  cleanFile: 'characters.clean.json',
  minFile: 'characters.min.json',
  maxRetries: 6,
};

const QUERY = /* GraphQL */ `
query ($page: Int, $perPage: Int) {
  Page(page: $page, perPage: $perPage) {
    pageInfo { total lastPage hasNextPage }
    characters(sort: [FAVOURITES_DESC]) {
      id
      favourites
      name { full native alternative }
      image { large medium }
      media(type: ANIME, sort: [POPULARITY_DESC], perPage: 1) {
        nodes { title { romaji english } }
      }
    }
  }
}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchPage(page, attempt = 1) {
  const res = await fetch(CFG.api, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query: QUERY, variables: { page, perPage: CFG.perPage } }),
  });

  if (res.status === 429) {
    const wait = Number(res.headers.get('retry-after') || 65);
    console.warn(`  ⏳ Rate-limited. Waiting ${wait}s...`);
    await sleep(wait * 1000);
    return fetchPage(page, 1);
  }

  if (!res.ok) {
    if (attempt > CFG.maxRetries) throw new Error(`HTTP ${res.status}`);
    const backoff = Math.min(2 ** attempt * 1000, 30000);
    console.warn(`  ⚠️ HTTP ${res.status} — retry ${attempt}/${CFG.maxRetries}`);
    await sleep(backoff);
    return fetchPage(page, attempt + 1);
  }

  const json = await res.json();
  if (json.errors) {
    if (attempt > CFG.maxRetries) throw new Error(JSON.stringify(json.errors));
    await sleep(2000 * attempt);
    return fetchPage(page, attempt + 1);
  }
  return json.data.Page;
}

function buildOutputs(all) {
  const seen = new Set();
  const cleaned = [];

  for (const c of all) {
    if (seen.has(c.id)) continue;
    seen.add(c.id);

    const img = c.image?.large || c.image?.medium;
    if (!img || img.includes('default')) continue;

    const t = c.media?.nodes?.[0]?.title;
    const anime = t?.english || t?.romaji;
    if (!anime) continue;

    cleaned.push({
      id: c.id,
      name: c.name.full,
      alts: [c.name.native, ...(c.name.alternative || [])].filter(Boolean),
      img,
      anime,
      animeRomaji: t.romaji !== anime ? t.romaji : undefined,
      fav: c.favourites ?? 0,
    });
  }

  fs.writeFileSync(CFG.cleanFile, JSON.stringify(cleaned, null, 2));

  const compact = cleaned.map((c) => [
    c.id, c.name, c.alts.join('|'), c.img,
    c.animeRomaji ? `${c.anime} | ${c.animeRomaji}` : c.anime,
    c.fav,
  ]);
  fs.writeFileSync(CFG.minFile,
    JSON.stringify({ v: 1, count: compact.length, sortedBy: 'favourites_desc', data: compact }));

  console.log(`📦 Done: ${cleaned.length} characters -> ${CFG.minFile}`);
}

async function main() {
  console.log('🚀 AniList character scraper starting…');
  let all = [];
  let startPage = 1;

  if (fs.existsSync(CFG.rawFile)) {
    try {
      all = JSON.parse(fs.readFileSync(CFG.rawFile, 'utf8'));
      startPage = Math.floor(all.length / CFG.perPage) + 1;
      console.log(`♻️  Resuming at page ${startPage} (${all.length} saved)`);
    } catch { /* start fresh */ }
  }

  for (let page = startPage; page <= CFG.pages; page++) {
    try {
      const data = await fetchPage(page);
      all.push(...data.characters);
      fs.writeFileSync(CFG.rawFile, JSON.stringify(all));
      console.log(`📄 ${page}/${CFG.pages}  total=${all.length}`);
      if (!data.pageInfo.hasNextPage) break;
      await sleep(CFG.delay);
    } catch (err) {
      console.error(`❌ Page ${page} failed: ${err.message} — progress saved, rerun to resume.`);
      process.exit(1);
    }
  }

  buildOutputs(all);
}

main();

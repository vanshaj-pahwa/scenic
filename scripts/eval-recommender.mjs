// Dev-only evaluation of the recommender. Not part of the app or its build.
//
//   node scripts/eval-recommender.mjs            offline, from saved fixtures
//   node scripts/eval-recommender.mjs --record   also fetch what is missing
//   node scripts/eval-recommender.mjs --config '{"scoring":{"linkRec":0.4}}'
//   node scripts/eval-recommender.mjs --json     machine-readable summary
//
// Leave-one-out: hide one liked title, run on the rest, and count a hit
// when the hidden title shows up in the top 20. The hidden title is left
// out of the seeds, the exclusions and the cache, so the test neither
// leaks the answer nor makes it unreachable. The same test is run for the
// current "Because you watched" logic and for a plain popularity list.
//
// Recording uses the dev key from .env.local, at most 5 requests at once
// and 400 in total across runs (it resumes from the fixture file). The key
// is never written to fixtures, logs or errors.

import { readFileSync, writeFileSync, existsSync } from "fs";
import { gzipSync, gunzipSync } from "zlib";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { recommend, createMemoryCache } from "../src/recommender/index.js";
import { PERSONAS } from "../src/recommender/__fixtures__/personas.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
// Gzipped: the recorded responses are a few megabytes of JSON.
const FIXTURES = join(ROOT, "src/recommender/__fixtures__/tmdb.json.gz");
const args = process.argv.slice(2);
const RECORD = args.includes("--record");
const JSON_OUT = args.includes("--json");
const configArg = args.indexOf("--config");
const CONFIG = configArg !== -1 ? JSON.parse(args[configArg + 1]) : undefined;
// Hard ceiling on recording requests, across every run. --max lowers it
// for a staged recording.
const maxArg = args.indexOf("--max");
const MAX_REQUESTS = Math.min(400, maxArg !== -1 ? Number(args[maxArg + 1]) : 400);
const TOP = 20;

const store = existsSync(FIXTURES)
  ? JSON.parse(gunzipSync(readFileSync(FIXTURES)).toString("utf8"))
  : { meta: { requests: 0, now: Date.now() }, entries: {} };
const save = () => writeFileSync(FIXTURES, gzipSync(JSON.stringify(store)));
const NOW = store.meta.now;

// ---------- recording ----------

let apiKey = null;
if (RECORD) {
  const env = readFileSync(join(ROOT, ".env.local"), "utf8");
  apiKey = ((env.match(/^REACT_APP_API_KEY=(.+)$/m) || [])[1] || "").trim();
  if (!apiKey) throw new Error("No REACT_APP_API_KEY in .env.local");
}

let active = 0;
const queue = [];
const slot = async () => {
  if (active >= 5) await new Promise((r) => queue.push(r));
  active += 1;
};
const done = () => {
  active -= 1;
  const next = queue.shift();
  if (next) next();
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// path and params only; the key is added here and goes nowhere else.
const live = async (path, params) => {
  if (store.meta.requests >= MAX_REQUESTS) throw new Error(`request budget used up (${path})`);
  await slot();
  try {
    for (let attempt = 0; attempt < 5; attempt++) {
      if (store.meta.requests >= MAX_REQUESTS) throw new Error(`request budget used up (${path})`);
      store.meta.requests += 1;
      const qs = new URLSearchParams({ ...params, api_key: apiKey });
      let res;
      try {
        res = await fetch(`https://api.themoviedb.org/3/${path}?${qs}`);
      } catch {
        await wait(500 * (attempt + 1));
        continue;
      }
      if (res.status === 429) {
        const after = Number(res.headers.get("retry-after")) || 2 ** attempt;
        await wait(after * 1000);
        continue;
      }
      if (!res.ok) throw new Error(`TMDB ${res.status} for ${path}`);
      return await res.json();
    }
    throw new Error(`TMDB gave up for ${path}`);
  } finally {
    done();
  }
};

// Keep only what the engine and the baselines read.
const trimItem = (r) => {
  const o = { id: r.id };
  if (r.title) o.title = r.title;
  if (r.name) o.name = r.name;
  if (r.poster_path) o.poster_path = r.poster_path;
  if (r.original_language) o.original_language = r.original_language;
  if (r.genre_ids) o.genre_ids = r.genre_ids;
  o.vote_average = r.vote_average;
  o.vote_count = r.vote_count;
  if (r.release_date) o.release_date = r.release_date;
  if (r.first_air_date) o.first_air_date = r.first_air_date;
  if (r.adult) o.adult = true;
  if (r.media_type) o.media_type = r.media_type;
  if (Number.isFinite(r.popularity)) o.popularity = Math.round(r.popularity * 10) / 10;
  return o;
};
const trimList = (block) => ({ results: ((block && block.results) || []).map(trimItem) });
const trimDetail = (r) => {
  const o = trimItem(r);
  o.genres = (r.genres || []).map((g) => ({ id: g.id }));
  const kw = (r.keywords && (r.keywords.keywords || r.keywords.results)) || [];
  o.keywords = { [r.keywords && r.keywords.results ? "results" : "keywords"]: kw.map((k) => ({ id: k.id, name: k.name })) };
  o.credits = {
    cast: ((r.credits && r.credits.cast) || []).slice(0, 5).map((c) => ({ id: c.id, name: c.name })),
    crew: ((r.credits && r.credits.crew) || []).filter((c) => c.job === "Director").map((c) => ({ id: c.id, name: c.name, job: c.job })),
  };
  if (r.created_by) o.created_by = r.created_by.map((c) => ({ id: c.id, name: c.name }));
  if (r.belongs_to_collection) o.belongs_to_collection = { id: r.belongs_to_collection.id };
  o.recommendations = trimList(r.recommendations);
  o.similar = trimList(r.similar);
  return o;
};

const missing = new Set();
let unsaved = 0;
const cached = async (key, fetcher) => {
  if (store.entries[key]) return store.entries[key];
  if (!RECORD) {
    missing.add(key);
    throw new Error(`not in fixtures: ${key}`);
  }
  const value = await fetcher();
  store.entries[key] = value;
  unsaved += 1;
  if (unsaved >= 10) {
    unsaved = 0;
    save();
  }
  return value;
};

const paramKey = (params) => Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join("&");

// The api object the engine expects, backed by fixtures.
const api = {
  detail: (mediaType, id) =>
    cached(`detail:${mediaType}:${id}`, async () =>
      trimDetail(await live(`${mediaType}/${id}`, { append_to_response: "keywords,credits,recommendations,similar" }))
    ),
  discover: (mediaType, params) =>
    cached(`discover:${mediaType}:${paramKey(params)}`, async () => trimList(await live(`discover/${mediaType}`, params))),
  search: (mediaType, q, year) =>
    cached(`search:${mediaType}:${q}:${year || ""}`, async () => {
      const params = { query: q };
      if (year) params[mediaType === "tv" ? "first_air_date_year" : "year"] = year;
      const r = await live(`search/${mediaType}`, params);
      const hit = (r.results || [])[0];
      if (!hit) throw new Error(`no search result for ${q}`);
      return { id: hit.id, title: hit.title || hit.name };
    }),
};

// ---------- personas ----------

const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
const resolve = async (ref) => {
  if (ref.id) {
    try {
      const d = await api.detail(ref.mediaType, ref.id);
      const title = d.title || d.name;
      if (norm(title).includes(norm(ref.q)) || norm(ref.q).includes(norm(title))) {
        return { mediaType: ref.mediaType, id: ref.id, title };
      }
    } catch {
      /* fall through to search */
    }
  }
  const hit = await api.search(ref.mediaType, ref.q, ref.year);
  await api.detail(ref.mediaType, hit.id).catch(() => {});
  return { mediaType: ref.mediaType, id: hit.id, title: hit.title };
};

const tasteOf = (liked, disliked = [], rating = "liked") => [
  ...liked.map((x) => ({ id: x.id, mediaType: x.mediaType, title: x.title, rating, ratedAt: NOW, watchedAt: NOW })),
  ...disliked.map((x) => ({ id: x.id, mediaType: x.mediaType, title: x.title, rating: "disliked", ratedAt: NOW, watchedAt: NOW })),
];
const keyOf = (x) => `${x.mediaType}:${x.id}`;

// ---------- the three contenders ----------

const runEngine = async (liked, disliked) => {
  const res = await recommend({ api, taste: tasteOf(liked, disliked), now: NOW, cache: createMemoryCache(), config: CONFIG, debug: true });
  return res;
};

// The logic of the current BecauseYouWatched row for one source title:
// its recommendations and similar lists, plus popular same-language,
// same-genre titles for non-English sources, same language first.
const currentRow = async (picked, excludeKeys) => {
  const d = await api.detail(picked.mediaType, picked.id);
  const lang = d.original_language;
  const genre = d.genres && d.genres[0] && d.genres[0].id;
  let candidates = [...d.recommendations.results, ...d.similar.results];
  if (lang && lang !== "en") {
    try {
      const params = { with_original_language: lang, sort_by: "popularity.desc" };
      if (genre) params.with_genres = genre;
      const disc = await api.discover(picked.mediaType, params);
      candidates = [...disc.results, ...candidates];
    } catch {
      /* best effort, as in the component */
    }
  }
  const seen = new Set();
  const recs = candidates
    .map((it) => ({ ...it, key: `${picked.mediaType}:${it.id}` }))
    .filter((it) => {
      if (it.id === picked.id || excludeKeys.has(it.key) || seen.has(it.key) || !it.poster_path) return false;
      seen.add(it.key);
      return true;
    });
  if (lang) recs.sort((a, b) => (a.original_language === lang ? 0 : 1) - (b.original_language === lang ? 0 : 1));
  return recs.slice(0, TOP).map((it) => it.key);
};

// The row picks one of the 5 most recent titles at random, so its hit rate
// is the average over those picks.
const currentHit = async (rest, hidden) => {
  const pool = rest.slice(0, 5);
  const exclude = new Set(rest.map(keyOf));
  let hits = 0;
  for (const p of pool) {
    const row = await currentRow(p, exclude).catch(() => []);
    if (row.includes(keyOf(hidden))) hits += 1;
  }
  return pool.length ? hits / pool.length : 0;
};

const popularTop = async (rest) => {
  const lists = await Promise.all(
    ["movie", "tv"].map(async (type) => {
      const r = await api.discover(type, { sort_by: "popularity.desc", include_adult: false }).catch(() => ({ results: [] }));
      return r.results.map((it) => ({ key: `${type}:${it.id}`, popularity: it.popularity || 0 }));
    })
  );
  const exclude = new Set(rest.map(keyOf));
  return lists.flat().filter((it) => !exclude.has(it.key)).sort((a, b) => b.popularity - a.popularity).slice(0, TOP).map((it) => it.key);
};

// ---------- run ----------

const out = { personas: [], cases: [] };
const resolved = [];
for (const p of PERSONAS) {
  const liked = [];
  for (const ref of p.liked) liked.push(await resolve(ref));
  const disliked = [];
  for (const ref of p.disliked || []) disliked.push(await resolve(ref));
  resolved.push({ ...p, liked, disliked });
}

// Full runs first (they also get recording priority), then leave-one-out.
for (const p of resolved) {
  const before = missing.size;
  const res = await runEngine(p.liked, p.disliked);
  out.personas.push({
    id: p.id,
    name: p.name,
    set: p.set,
    status: res.status,
    requests: res.stats.requests,
    failed: res.stats.failed,
    missing: missing.size - before,
    seeds: res.seeds.map((s) => s.title),
    liked: p.liked.map((x) => x.title),
    disliked: p.disliked.map((x) => x.title),
    top: res.items.slice(0, 12).map((it) => ({
      title: it.title, type: it.mediaType, lang: it.lang, score: it.score, seed: it.mainSeed.title,
      reasons: it.reasons.map((r) => r.label), explore: it.explore, detailed: it.detailed, genres: it.genres,
    })),
    all: res.items.map((it) => ({ key: it.key, seed: it.mainSeed.key, lang: it.lang, genres: it.genres, mediaType: it.mediaType })),
  });
}

for (const p of resolved) {
  // "show" personas are for reading the lists, not for scoring.
  if (p.set === "show" || p.liked.length < 4) continue;
  for (const hidden of p.liked) {
    const rest = p.liked.filter((x) => x !== hidden);
    const before = missing.size;
    const res = await runEngine(rest, p.disliked);
    const rank = res.items.findIndex((it) => it.key === keyOf(hidden));
    const pop = await popularTop(rest);
    out.cases.push({
      persona: p.id,
      set: p.set,
      hidden: hidden.title,
      engineRank: rank === -1 ? null : rank + 1,
      // How far the hidden title got: was it a candidate at all, did it
      // get a detail fetch, and where did it score before re-ranking.
      inPool: res.debug ? res.debug.pool.includes(keyOf(hidden)) : null,
      gotDetail: res.debug ? res.debug.picked.includes(keyOf(hidden)) : null,
      scoreRank: res.debug ? res.debug.scoreRank[keyOf(hidden)] || null : null,
      poolSize: res.debug ? res.debug.pool.length : null,
      engine: rank !== -1 && rank < TOP ? 1 : 0,
      current: await currentHit(rest, hidden),
      popular: pop.includes(keyOf(hidden)) ? 1 : 0,
      missing: missing.size - before,
    });
  }
}

// Request counts for one cold and one warm run (same cache).
{
  const p = resolved[0];
  const cache = createMemoryCache();
  const input = { api, taste: tasteOf(p.liked), now: NOW, cache, config: CONFIG };
  const cold = await recommend(input);
  const warm = await recommend({ ...input, now: NOW + 60000 });
  out.requests = { cold: cold.stats.requests, warm: warm.stats.requests, warmFromCache: warm.stats.fromCache };
}

if (RECORD) save();
out.fixtures = { requestsUsed: store.meta.requests, entries: Object.keys(store.entries).length, missing: missing.size };

const rate = (cases, field) => (cases.length ? cases.reduce((s, c) => s + c[field], 0) / cases.length : 0);
const summary = (label, cases) => ({
  label,
  cases: cases.length,
  engine: rate(cases, "engine"),
  current: rate(cases, "current"),
  popular: rate(cases, "popular"),
});
out.summary = [
  summary("all", out.cases),
  summary("tune", out.cases.filter((c) => c.set === "tune")),
  summary("heldout", out.cases.filter((c) => c.set === "heldout")),
  summary("fully recorded runs only", out.cases.filter((c) => c.missing === 0)),
];

if (JSON_OUT) {
  console.log(JSON.stringify(out));
} else {
  const pct = (n) => `${(n * 100).toFixed(0)}%`.padStart(5);
  console.log(`\nHit rate at ${TOP} (leave one out)`);
  console.log("set".padEnd(28), "cases", "engine", "current", "popular");
  for (const s of out.summary) console.log(s.label.padEnd(28), String(s.cases).padStart(5), pct(s.engine).padStart(6), pct(s.current).padStart(7), pct(s.popular).padStart(7));
  console.log("\nPer case (engine rank of the hidden title, - means not in the list)");
  for (const c of out.cases) {
    const where = !c.inPool ? "never a candidate" : !c.gotDetail ? `candidate, no detail (score rank ${c.scoreRank})` : `scored ${c.scoreRank} of ${c.poolSize}`;
    console.log(`  ${c.persona.padEnd(9)} ${c.hidden.padEnd(32).slice(0, 32)} engine ${String(c.engineRank || "-").padStart(3)}  current ${pct(c.current)}  popular ${c.popular}  missing ${String(c.missing).padStart(2)}  ${where}`);
  }
  for (const p of out.personas) {
    console.log(`\n${p.name} [${p.status}, ${p.requests} requests, ${p.missing} not in fixtures]`);
    console.log(`  liked: ${p.liked.join(", ")}${p.disliked.length ? ` | disliked: ${p.disliked.join(", ")}` : ""}`);
    p.top.forEach((it, i) => {
      console.log(`  ${String(i + 1).padStart(2)}. ${it.title.padEnd(36).slice(0, 36)} ${it.score.toFixed(3)}  ${it.explore ? "(explore)" : `from ${it.seed}`}: ${it.reasons.join(", ")}${it.detailed ? "" : " [list data only]"}`);
    });
  }
  console.log(`\nRequests for one persona: cold ${out.requests.cold}, warm ${out.requests.warm}`);
  console.log(`Fixtures: ${out.fixtures.entries} entries, ${out.fixtures.requestsUsed} of ${MAX_REQUESTS} recording requests used, ${out.fixtures.missing} lookups not in fixtures`);
}

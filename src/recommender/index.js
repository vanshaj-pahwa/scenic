// The recommendation engine. Pure orchestration: the API, the clock, the
// cache and the random source all come in as arguments, so the same code
// runs in the app, in Jest and in the evaluation script.
//
// Request budget on a cold load: up to 10 seed details, 3 dislike details,
// 4 Discover queries and the rest (at most 30) on candidate details, never
// more than 45 in total and 5 at once. A warm load with unchanged taste
// returns the cached list and makes none.

import { mergeConfig } from "./config.js";
import { normalizeDetail, normalizeListItem, keyOf } from "./normalize.js";
import { buildSignals } from "./signals.js";
import { buildIdf, vectorOf, makeSimilarity, EMPTY_VECTOR } from "./similarity.js";
import { selectSeeds, buildDiscoverQueries, queryKey, buildPool, pickForDetail, rejectReason } from "./candidates.js";
import { scoreCandidate, bayesianRating, reasonText } from "./score.js";
import { rerank } from "./rerank.js";
import { createFetcher } from "./fetcher.js";
import { createMemoryCache, readFresh, put } from "./cache.js";
import { seededRandom, dayStamp, textHash } from "./random.js";

export { DEFAULT_CONFIG } from "./config.js";
export { createMemoryCache, createIdbCache } from "./cache.js";
export { reasonText } from "./score.js";

const RESULT_KEY = "result";
const LAST_GOOD_KEY = "last-good";

// Changes whenever the taste does: which titles are signals, of what
// kind, and what is excluded. Weights drift with time and are left out.
export const tasteSignature = (signals, resetAt = 0) =>
  textHash(
    [
      signals.seeds.map((s) => `${s.key}=${s.kind}`).join(","),
      signals.dislikes.map((s) => s.key).join(","),
      [...signals.exclude].sort().join(","),
      resetAt,
    ].join("|")
  );

const toPick = (c) => ({
  key: c.item.key,
  id: c.item.id,
  mediaType: c.item.mediaType,
  title: c.item.title,
  posterPath: c.item.posterPath,
  backdropPath: c.item.backdropPath || null,
  voteAverage: c.item.voteAverage,
  voteCount: c.item.voteCount,
  date: c.item.date,
  year: c.item.year,
  lang: c.item.lang,
  genres: c.item.genres || [],
  score: Math.round(c.score * 1000) / 1000,
  mainSeed: { key: c.mainSeed.key, id: c.mainSeed.id, mediaType: c.mainSeed.mediaType, title: c.mainSeed.title },
  reasons: c.reasons.map((r) => ({ type: r.type, label: r.label })),
  reason: reasonText(c),
  explore: Boolean(c.explore),
  detailed: Boolean(c.item.detailed),
});

// Inputs:
//   api: { detail(mediaType, id, config), discover(mediaType, params) }
//   taste, saved, episodes, continueList, resetAt: plain data from the stores
//   now: epoch ms. cache: see cache.js. random: () => 0..1 (default: seeded
//   by the local date). signal: optional AbortSignal. config: overrides.
// Resolves to { status, items, seeds, stats, signature }. status is "ok",
// "few" (1 or 2 seeds, blended with quality titles), "cold" (no seeds: show
// the starter picker), "stale" (everything failed: last good list) or
// "error". Never rejects.
export const recommend = async ({
  api,
  taste = [],
  saved = [],
  episodes = {},
  continueList = [],
  resetAt = 0,
  now = Date.now(),
  cache = createMemoryCache(),
  random = null,
  signal = null,
  config: overrides,
  debug = false,
  // "movie:123": only this title's picks ("Because you watched X"). The
  // exclusions still come from the whole taste.
  onlySeed = null,
} = {}) => {
  const config = mergeConfig(overrides);
  const signals = buildSignals({ taste, saved, episodes, continueList, resetAt, now, config });
  const signature = tasteSignature(signals, resetAt);
  const day = dayStamp(now);
  const stats = { requests: 0, failed: 0, skipped: 0, fromCache: false };

  let seedSignals = signals.seeds;
  if (onlySeed) {
    // Rated "Not for me": there is nothing to recommend from it.
    if (signals.dislikes.some((d) => d.key === onlySeed)) {
      return { status: "disliked", items: [], seeds: [], stats, signature };
    }
    const found = signals.seeds.find((s) => s.key === onlySeed);
    const entry = taste.find((e) => e && keyOf(e.mediaType, Number(e.id)) === onlySeed);
    // A title that no longer counts as a signal (old, or from before a
    // reset) can still be asked about directly.
    seedSignals = found
      ? [found]
      : entry
        ? [{ key: onlySeed, id: Number(entry.id), mediaType: entry.mediaType, title: entry.title || "", posterPath: entry.posterPath || null, weight: 1, kind: "watched" }]
        : [];
  }
  if (seedSignals.length === 0) {
    return { status: "cold", items: [], seeds: [], stats, signature };
  }

  const resultKey = onlySeed ? `${RESULT_KEY}:${onlySeed}` : RESULT_KEY;
  const warm = await readFresh(cache, resultKey, config.cache.resultTtl, now);
  if (warm && warm.signature === signature && warm.day === day && Array.isArray(warm.items)) {
    return { ...warm, stats: { ...stats, fromCache: true } };
  }

  const fetcher = createFetcher({ api, signal, ...config.budget });
  const features = new Map();
  const featureOf = (key) => features.get(key) || null;

  const loadFeature = async (mediaType, id) => {
    const key = keyOf(mediaType, id);
    if (features.has(key)) return features.get(key);
    let f = await readFresh(cache, `f:${key}`, config.cache.featureTtl, now);
    if (!f) {
      const res = await fetcher.detail(mediaType, id);
      f = res.ok ? normalizeDetail(res.value, mediaType) : null;
      if (f) await put(cache, `f:${key}`, f, now);
    }
    if (f) features.set(key, f);
    return f;
  };

  // If the run cannot produce a list, fall back to the last good one,
  // minus anything that has since been watched, saved or hidden.
  const fallback = async (reason) => {
    Object.assign(stats, fetcher.stats);
    if (signal && signal.aborted) return { status: "aborted", items: [], seeds: [], stats, signature };
    const last = onlySeed ? null : await readFresh(cache, LAST_GOOD_KEY, Infinity, now);
    if (last && Array.isArray(last.items) && last.items.length) {
      const items = last.items.filter((it) => it && !signals.exclude.has(it.key));
      return { ...last, status: "stale", items, stats, signature, reason };
    }
    return { status: "error", items: [], seeds: [], stats, signature, reason };
  };

  // 1. Seeds and dislikes.
  const wantedSeeds = seedSignals.slice(0, config.seeds.fetch);
  const wantedDislikes = signals.dislikes.slice(0, config.seeds.dislikes);
  await Promise.all([...wantedSeeds, ...wantedDislikes].map((s) => loadFeature(s.mediaType, s.id)));
  const withTitle = (s) => ({ ...s, title: s.title || featureOf(s.key).title });
  const loadedSeeds = wantedSeeds.filter((s) => featureOf(s.key)).map(withTitle);
  const dislikes = wantedDislikes.filter((s) => featureOf(s.key)).map(withTitle);
  if (loadedSeeds.length === 0) return fallback("no seed could be loaded");

  // Vectors are rebuilt when the IDF corpus grows.
  let idf = buildIdf([...features.values()]);
  let vecs = new Map();
  const listItems = new Map();
  const vec = (key) => {
    if (!vecs.has(key)) {
      const item = featureOf(key) || listItems.get(key);
      vecs.set(key, item ? vectorOf(item, idf) : EMPTY_VECTOR);
    }
    return vecs.get(key);
  };
  const simFull = makeSimilarity(config.features, "full");
  const simList = makeSimilarity(config.features, "list");

  const seeds = selectSeeds(loadedSeeds, vec, simFull, config.seeds);
  // One or two seeds are blended with well-rated titles. Not when a single
  // title was asked for on purpose.
  const fewSeeds = seeds.length <= 2 && !onlySeed;
  const maxWeight = Math.max(...seeds.map((s) => s.weight));
  // Share of the seed weight per original language.
  const langShares = new Map();
  const totalWeight = seeds.reduce((s, x) => s + x.weight, 0);
  for (const s of seeds) {
    const lang = featureOf(s.key).lang;
    if (lang) langShares.set(lang, (langShares.get(lang) || 0) + s.weight / totalWeight);
  }

  // 2. Discover.
  const queries = buildDiscoverQueries(seeds, featureOf, config.candidates, { fewSeeds, now });
  const discoverResults = await Promise.all(
    queries.map(async (query) => {
      const id = `q:${queryKey(query)}`;
      let items = await readFresh(cache, id, config.cache.listTtl, now);
      if (!items) {
        const res = await fetcher.discover(query.mediaType, query.params);
        if (!res.ok) return { query, items: [] };
        items = ((Array.isArray(res.value.results) && res.value.results) || [])
          .map((r) => normalizeListItem(r, query.mediaType))
          .filter(Boolean);
        await put(cache, id, items, now);
      }
      return { query, items };
    })
  );

  // 3. Pool, minus everything that must not be recommended.
  const exclude = new Set(signals.exclude);
  for (const s of [...signals.seeds, ...signals.dislikes]) exclude.add(s.key);
  const pool = buildPool({ seeds, featureOf, discoverResults, exclude, now });
  for (const c of pool.values()) listItems.set(c.item.key, c.item);
  if (pool.size === 0) return fallback("no candidates");

  // 4. Pre-rank on list data, then fetch details for the best only.
  const P = config.candidates.prerank;
  const preCtx = {
    seeds,
    dislikes,
    vec,
    sim: simList,
    maxWeight,
    langShares,
    links: P,
    cfg: { ...config.scoring, multiSeed: P.multiSeed, langAffinity: P.langAffinity, multiDiscoverShare: 0, discoverGenreFit: 0 },
    qualityWeight: P.quality,
  };
  const preScored = [];
  for (const c of pool.values()) {
    const s = scoreCandidate(c, preCtx);
    if (s) preScored.push({ ...c, ...s });
  }
  const picked = pickForDetail(preScored, seeds, config.candidates.detailMax);
  await Promise.all(picked.map((c) => loadFeature(c.item.mediaType, c.item.id)));
  Object.assign(stats, fetcher.stats);
  if (signal && signal.aborted) return fallback("aborted");

  // 5. Final scoring. Candidates with details use every feature. The rest
  // are compared on genres, language and decade only, so a failed detail
  // call costs a title some rank but never empties the row.
  idf = buildIdf([...features.values()]);
  vecs = new Map();
  const ctx = {
    seeds,
    dislikes,
    vec,
    sim: simFull,
    maxWeight,
    langShares,
    links: config.scoring,
    cfg: config.scoring,
    qualityWeight: config.scoring.quality,
  };
  const scored = [];
  for (const c of pool.values()) {
    const f = featureOf(c.item.key);
    // A detail response can reveal what the list entry hid.
    if (f && rejectReason(f, exclude, now)) continue;
    const cand = f ? { item: f, sources: c.sources } : c;
    const s = scoreCandidate(cand, ctx);
    if (s) scored.push({ ...cand, ...s });
  }
  if (scored.length === 0) return fallback("nothing could be scored");

  // Exploration: well rated, and a weaker match than most of the list.
  // With only one or two seeds the slots go to well-rated titles in the
  // same languages instead (the Discover results), and there are more of
  // them, rather than pretending to know the user's taste.
  const matches = scored.map((c) => c.parts.bestMatch).sort((a, b) => a - b);
  const median = matches[Math.floor(matches.length / 2)];
  const discoverOnly = (c) => [...c.sources.values()].every((via) => via === "discover");
  const explorePool = scored
    .filter((c) => (fewSeeds ? discoverOnly(c) : c.parts.bestMatch < median) && c.parts.penalty === 0)
    .map((c) => ({ c, r: bayesianRating(c.item.voteAverage, c.item.voteCount, config.scoring) }))
    .filter((x) => x.r >= config.rerank.exploreMinRating)
    .sort((a, b) => b.r - a.r || (a.c.item.key < b.c.item.key ? -1 : 1))
    .map((x) => x.c);

  const rng = random || seededRandom(`${day}|${signature}`);
  const ordered = rerank(fewSeeds ? scored.filter((c) => !discoverOnly(c)) : scored, {
    vec,
    sim: simFull,
    config,
    random: rng,
    limit: config.limit,
    explorePool,
    exploreShare: fewSeeds ? config.rerank.fewSeedsExploreShare : undefined,
    seeds,
  });

  const result = {
    status: fewSeeds ? "few" : "ok",
    onlySeed,
    items: ordered.map(toPick),
    seeds: seeds.map((s) => ({ key: s.key, id: s.id, mediaType: s.mediaType, title: s.title, posterPath: s.posterPath || featureOf(s.key).posterPath, kind: s.kind, weight: Math.round(s.weight * 100) / 100 })),
    signature,
    day,
  };
  await put(cache, resultKey, result, now);
  if (!onlySeed) await put(cache, LAST_GOOD_KEY, result, now);
  if (debug) {
    // For the evaluation script: where each candidate got to.
    const byScore = [...scored].sort((a, b) => b.score - a.score);
    return {
      ...result,
      stats,
      debug: {
        pool: [...pool.keys()],
        picked: picked.map((c) => c.item.key),
        scoreRank: Object.fromEntries(byScore.map((c, i) => [c.item.key, i + 1])),
        queries: queries.map((q) => queryKey(q)),
        pre: Object.fromEntries(
          preScored.map((c) => [c.item.key, { seed: c.mainSeed.title, score: Math.round(c.score * 1000) / 1000, via: [...c.sources.values()].join("+") }])
        ),
      },
    };
  }
  return { ...result, stats };
};

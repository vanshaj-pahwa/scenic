import { recommend, createMemoryCache, createIdbCache, tasteSignature } from "./index.js";
import { readFresh, put } from "./cache.js";
import { rerank } from "./rerank.js";
import { makeSimilarity, vectorOf, buildIdf } from "./similarity.js";
import { DEFAULT_CONFIG } from "./config.js";
import { makeApi, liked, NOW, DAY } from "./testKit.js";

// A small catalog with three different tastes.
const THRILLER = [53, 80, 9648];
const A = { id: 1, title: "Seed Thriller", genres: THRILLER, keywords: ["serial killer", "detective"], director: "Dana Fincher", recs: [11, 12, 13, 14, 15, 16, 17, 41, 42, 43, 44], similar: [18, 19] };
const B = { id: 2, type: "tv", title: "Seed Village Comedy", lang: "hi", genres: [35, 18], keywords: ["village", "small town"], recs: [21, 22, 23], similar: [24] };
const C = { id: 3, title: "Seed Anime Film", lang: "ja", genres: [16, 14], keywords: ["anime", "magic"], recs: [31, 32, 33] };
const HORROR = { id: 5, title: "Disliked Horror", genres: [27, 53], keywords: ["haunted house", "ghost"], recs: [51] };
const cand = (id, over = {}) => ({ id, genres: THRILLER, keywords: ["detective"], ...over });
const CATALOG = [
  A, B, C, HORROR,
  cand(11, { title: "Close Match", keywords: ["serial killer", "detective"], director: "Dana Fincher" }),
  cand(12, { title: "Good Match" }),
  cand(13, { title: "Horror Leaning", genres: [27, 53], keywords: ["haunted house", "ghost"] }),
  cand(14, { title: "Adult One", adult: true }),
  cand(15, { title: "No Poster", poster: null }),
  cand(16, { title: "Not Out Yet", date: "2099-01-01" }),
  cand(17, { title: "No Date", date: null }),
  cand(18, { title: "Similar One" }),
  cand(19, { title: "Obscure Gem", vote: 9.6, votes: 9 }),
  cand(41, { title: "Saga", collection: 500 }),
  cand(42, { title: "Saga 2", collection: 500 }),
  cand(43, { title: "Saga 3", collection: 500 }),
  cand(44, { title: "Saga 4", collection: 500 }),
  ...[21, 22, 23, 24].map((id) => ({ id, type: "tv", title: `Village ${id}`, lang: "hi", genres: [35, 18], keywords: ["village"] })),
  ...[31, 32, 33].map((id) => ({ id, title: `Anime ${id}`, lang: "ja", genres: [16, 14], keywords: ["anime"] })),
  { id: 51, title: "More Horror", genres: [27], keywords: ["ghost"] },
  { id: 7, title: "Movie Seven", genres: THRILLER },
  { id: 7, type: "tv", title: "Show Seven", genres: [80, 9648] },
];
const DISCOVER = [{ id: 90, title: "Well Rated Thriller", genres: THRILLER, vote: 8.6, votes: 9000 }, { id: 91, title: "Well Rated Other", genres: [18], vote: 8.4, votes: 8000 }];

const setup = (extra = {}) => {
  const kit = makeApi(extra.catalog || CATALOG, { discover: extra.discover || DISCOVER });
  const cache = createMemoryCache();
  const base = { api: kit.api, now: NOW, cache };
  return { ...kit, cache, run: (input) => recommend({ ...base, ...input }) };
};
const three = [liked(A), liked(B), liked(C)];
const keys = (res) => res.items.map((it) => it.key);

describe("exclusions", () => {
  test("adult, unreleased, undated and posterless titles and the seeds themselves never appear", async () => {
    const { run } = setup();
    const res = await run({ taste: three });
    expect(res.status).toBe("ok");
    for (const k of ["movie:14", "movie:15", "movie:16", "movie:17", "movie:1", "tv:2", "movie:3"]) expect(keys(res)).not.toContain(k);
    expect(keys(res)).toContain("movie:11");
  });

  test("watched, rated, saved, hidden, disliked and in-progress titles never appear", async () => {
    const { run } = setup();
    const res = await run({
      taste: [
        ...three,
        { id: 11, mediaType: "movie", watchedAt: NOW - 400 * DAY, watchedSource: "auto" },
        { id: 12, mediaType: "movie", hidden: true },
        { id: 13, mediaType: "movie", rating: "disliked", ratedAt: NOW },
        { id: 31, mediaType: "movie", rating: "liked", ratedAt: NOW }, // rated, not watched
      ],
      saved: [{ id: 18, mediaType: "movie", addedAt: NOW }],
      continueList: [{ id: 21, mediaType: "tv" }],
      episodes: { 22: { episodes: { S1E1: { watchedAt: NOW } } } },
    });
    for (const k of ["movie:11", "movie:12", "movie:13", "movie:31", "movie:18", "tv:21", "tv:22"]) expect(keys(res)).not.toContain(k);
    expect(res.items.length).toBeGreaterThan(3);
  });

  test("titles watched before a reset stay excluded although they stop being signals", async () => {
    const { run } = setup();
    const res = await run({
      resetAt: NOW - DAY,
      taste: [liked(A), { id: 11, mediaType: "movie", watchedAt: NOW - 9 * DAY, watchedSource: "auto" }, { id: 3, mediaType: "movie", watchedAt: NOW - 9 * DAY, watchedSource: "auto" }],
    });
    expect(keys(res)).not.toContain("movie:11");
    expect(res.seeds.map((s) => s.key)).toEqual(["movie:1"]);
  });

  test("a movie and a series with the same id are different titles", async () => {
    const withSeven = [...CATALOG.filter((s) => s !== A), { ...A, recs: [11, 12, "tv:7"] }];
    const { run } = setup({ catalog: withSeven });
    const res = await run({ taste: [...three, { id: 7, mediaType: "movie", watchedAt: NOW, watchedSource: "auto" }] });
    expect(keys(res)).toContain("tv:7");
    expect(keys(res)).not.toContain("movie:7");
  });
});

describe("scoring", () => {
  test("the closest match to a seed comes first for that seed, with reasons from the score", async () => {
    const { run } = setup();
    const res = await run({ taste: [liked(A), liked(B), liked(C)] });
    const fromA = res.items.filter((it) => it.mainSeed.key === "movie:1" && !it.explore);
    expect(fromA[0].key).toBe("movie:11");
    expect(fromA[0].reason).toMatch(/^Like Seed Thriller: /);
    expect(fromA[0].reasons.length).toBeGreaterThan(0);
    expect(fromA[0].reasons.length).toBeLessThanOrEqual(2);
    const labels = fromA[0].reasons.map((r) => r.label).join(" ");
    expect(labels).toMatch(/serial killer|director Dana Fincher|viewers also liked it/);
  });

  test("every taste is represented, not a blend of them", async () => {
    const { run } = setup();
    const res = await run({ taste: three });
    const seeds = new Set(res.items.slice(0, 8).map((it) => it.mainSeed.key));
    expect(seeds).toEqual(new Set(["movie:1", "tv:2", "movie:3"]));
  });

  test("similarity to a disliked title pushes a candidate down", async () => {
    const scoreOf = async (taste, key) => {
      const { run } = setup();
      const res = await run({ taste });
      return res.items.find((it) => it.key === key).score;
    };
    const dislike = liked(HORROR, NOW, "disliked");
    const before = await scoreOf([liked(A)], "movie:13");
    const after = await scoreOf([liked(A), dislike], "movie:13");
    expect(after).toBeLessThan(before - 0.05);
    // A title that has nothing in common with the dislike keeps its score.
    expect(await scoreOf([liked(A), dislike], "movie:11")).toBeCloseTo(await scoreOf([liked(A)], "movie:11"), 2);
  });

  test("a 9.6 with 9 votes does not outrank the same title with a solid rating", async () => {
    const { run } = setup();
    const res = await run({ taste: [liked(A)] });
    const pos = (k) => res.items.findIndex((it) => it.key === k);
    expect(pos("movie:18")).toBeLessThan(pos("movie:19"));
  });
});

describe("variety", () => {
  test("at most 2 titles from one franchise", async () => {
    const { run } = setup();
    const res = await run({ taste: three });
    expect(res.items.filter((it) => [41, 42, 43, 44].includes(it.id)).length).toBeLessThanOrEqual(2);
  });

  test("at most 3 in a row from the same seed while another seed has titles left", async () => {
    const big = [
      { ...A, recs: Array.from({ length: 14 }, (_, i) => 100 + i) },
      { ...B, recs: Array.from({ length: 6 }, (_, i) => 200 + i), similar: [] },
      ...Array.from({ length: 14 }, (_, i) => cand(100 + i, { title: `T${i}`, keywords: ["serial killer", "detective"], vote: 8.5, votes: 5000 })),
      ...Array.from({ length: 6 }, (_, i) => ({ id: 200 + i, type: "tv", title: `V${i}`, lang: "hi", genres: [35, 18], keywords: ["village"], vote: 6, votes: 50 })),
    ];
    const { run } = setup({ catalog: big, discover: [] });
    const res = await run({ taste: [liked(A, NOW, "loved"), liked(B, NOW - 300 * DAY)] });
    const picks = res.items.filter((it) => !it.explore);
    let lastOther = -1;
    picks.forEach((it, i) => { if (it.mainSeed.key === "tv:2") lastOther = i; });
    let run3 = 0;
    for (let i = 0; i <= lastOther; i++) {
      run3 = picks[i].mainSeed.key === "movie:1" ? run3 + 1 : 0;
      expect(run3).toBeLessThanOrEqual(3);
    }
    expect(lastOther).toBeGreaterThan(0);
  });

  test("about a tenth of the slots explore, and they are marked", () => {
    const item = (id, extra) => ({ item: { key: `movie:${id}`, id, mediaType: "movie", title: `T${id}`, genres: ["Drama"], collection: null, ...extra }, mainSeed: { key: "movie:1", weight: 1 }, score: 1 - id / 1000, reasons: [] });
    const scored = Array.from({ length: 30 }, (_, i) => item(i + 1));
    const explorePool = [item(900), item(901), item(902)];
    const idf = buildIdf([]);
    const out = rerank(scored, {
      vec: (key) => vectorOf({ genres: ["Drama"], key }, idf),
      sim: makeSimilarity(DEFAULT_CONFIG.features),
      config: { ...DEFAULT_CONFIG, rerank: { ...DEFAULT_CONFIG.rerank, maxRunSameSeed: 99 } },
      random: () => 0,
      limit: 30,
      explorePool,
      seeds: [{ key: "movie:1", weight: 1 }],
    });
    expect(out).toHaveLength(30);
    expect(out.map((c, i) => (c.explore ? i + 1 : null)).filter(Boolean)).toEqual([10, 20, 30]);
  });
});

describe("cold start", () => {
  test("no seeds: says so instead of faking personalization, and makes no requests", async () => {
    const { run, calls } = setup();
    const res = await run({ taste: [] });
    expect(res).toMatchObject({ status: "cold", items: [] });
    expect(calls.detail.length + calls.discover.length).toBe(0);
    // Only dislikes or hidden titles is still cold.
    expect((await run({ taste: [liked(HORROR, NOW, "disliked"), { id: 11, mediaType: "movie", hidden: true }] })).status).toBe("cold");
  });

  test("one or two seeds: blended with well-rated titles in the same language", async () => {
    const { run, calls } = setup();
    const res = await run({ taste: [liked(A)] });
    expect(res.status).toBe("few");
    const blended = res.items.filter((it) => it.explore);
    expect(blended.length).toBeGreaterThan(0);
    expect(blended.every((it) => [90, 91].includes(it.id))).toBe(true);
    expect(res.items.filter((it) => !it.explore).length).toBeGreaterThan(blended.length);
    // English is asked for too when there are this few seeds.
    expect(calls.discover.some((c) => c.params.with_original_language === "en")).toBe(true);
    expect(calls.discover.every((c) => c.params.sort_by === "vote_average.desc")).toBe(true);
  });

  test("non-English seeds get a same-language Discover query, never sorted by popularity", async () => {
    const { run, calls } = setup();
    await run({ taste: three });
    const langs = calls.discover.map((c) => c.params.with_original_language).filter(Boolean);
    expect(langs).toEqual(expect.arrayContaining(["hi", "ja"]));
    expect(calls.discover.length).toBeLessThanOrEqual(4);
    expect(calls.discover.some((c) => /popularity/.test(c.params.sort_by))).toBe(false);
  });
});

describe("requests", () => {
  const bigCatalog = () => {
    const seeds = Array.from({ length: 14 }, (_, i) => ({ id: i + 1, title: `Seed ${i + 1}`, genres: [[53], [35], [16], [878], [10749]][i % 5], keywords: [`k${i}`], recs: Array.from({ length: 20 }, (_, j) => 1000 + i * 20 + j) }));
    const cands = Array.from({ length: 280 }, (_, j) => cand(1000 + j, { title: `C${j}`, genres: [[53], [35], [16], [878], [10749]][Math.floor(j / 20) % 5], keywords: [`k${Math.floor(j / 20)}`] }));
    return { seeds, catalog: [...seeds, ...cands, HORROR] };
  };

  test("a cold load stays within 45 requests and 5 at once, with one detail call per title", async () => {
    const { seeds, catalog } = bigCatalog();
    const { run, calls } = setup({ catalog });
    const res = await run({ taste: [...seeds.map((s) => liked(s)), liked(HORROR, NOW, "disliked")] });
    expect(res.status).toBe("ok");
    expect(res.stats.requests).toBeLessThanOrEqual(45);
    expect(calls.detail.length + calls.discover.length).toBe(res.stats.requests);
    expect(calls.peak).toBeLessThanOrEqual(5);
    expect(res.seeds.length).toBeLessThanOrEqual(8);
    expect(calls.detail.filter((c) => c.id >= 1000).length).toBeLessThanOrEqual(30);
    expect(calls.detail.every((c) => c.config.params.append_to_response === "keywords,credits,recommendations,similar")).toBe(true);
    const ids = calls.detail.map((c) => `${c.type}:${c.id}`);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("a warm load with unchanged taste makes none and returns the same list", async () => {
    const { run, calls } = setup();
    const cold = await run({ taste: three });
    const before = calls.detail.length + calls.discover.length;
    const warm = await run({ taste: three, now: NOW + 60 * 60 * 1000 });
    expect(calls.detail.length + calls.discover.length).toBe(before);
    expect(warm.stats).toMatchObject({ requests: 0, fromCache: true });
    expect(keys(warm)).toEqual(keys(cold));
  });

  test("the list cache expires after 6 hours, but features are still cached", async () => {
    const { run, calls } = setup();
    await run({ taste: three });
    const details = calls.detail.length;
    const later = await run({ taste: three, now: NOW + 7 * 60 * 60 * 1000 });
    expect(later.stats.fromCache).toBe(false);
    expect(calls.detail.length).toBe(details);
    expect(later.stats.requests).toBe(0);
  });

  test("a taste change invalidates the cached list", async () => {
    const { run } = setup();
    const first = await run({ taste: three });
    const second = await run({ taste: [...three, { id: 11, mediaType: "movie", watchedAt: NOW, watchedSource: "auto" }] });
    expect(second.stats.fromCache).toBe(false);
    expect(second.signature).not.toBe(first.signature);
    expect(keys(second)).not.toContain("movie:11");
  });

  test("the order is stable within a day whatever the cache holds", async () => {
    const a = await setup().run({ taste: three });
    const b = await setup().run({ taste: three, now: NOW + 3 * 60 * 60 * 1000 });
    expect(keys(a)).toEqual(keys(b));
  });
});

describe("failures", () => {
  test("failed candidate details cost rank, never the row", async () => {
    const { run, failing } = setup();
    for (const id of [11, 12, 18, 21, 31]) failing.add(`${id === 21 ? "tv" : "movie"}:${id}`);
    const res = await run({ taste: three });
    expect(res.status).toBe("ok");
    expect(res.stats.failed).toBe(5);
    const byKey = Object.fromEntries(res.items.map((it) => [it.key, it]));
    expect(byKey["movie:11"]).toMatchObject({ detailed: false });
    expect(byKey["movie:41"] || byKey["movie:42"] || byKey["movie:43"]).toMatchObject({ detailed: true });
  });

  test("every Discover call failing still gives a list", async () => {
    const { run, failing } = setup();
    failing.add("discover");
    const res = await run({ taste: three });
    expect(res.status).toBe("ok");
    expect(res.items.length).toBeGreaterThan(5);
  });

  test("one seed failing leaves the others", async () => {
    const { run, failing } = setup();
    failing.add("tv:2");
    const res = await run({ taste: three });
    expect(res.status).toBe("few");
    expect(res.seeds.map((s) => s.key).sort()).toEqual(["movie:1", "movie:3"]);
  });

  test("everything failing shows the last good list, minus what was watched since", async () => {
    const { run, failing, cache } = setup();
    const good = await run({ taste: three });
    failing.add("*");
    // Drop the feature cache so the run really has nothing to work with.
    for (const s of CATALOG) await cache.delete(`f:${s.type || "movie"}:${s.id}`);
    const res = await run({ taste: [...three, { id: 12, mediaType: "movie", watchedAt: NOW, watchedSource: "auto" }], now: NOW + 1000 });
    expect(res.status).toBe("stale");
    expect(keys(res)).toEqual(keys(good).filter((k) => k !== "movie:12"));
  });

  test("everything failing with nothing cached is an error state, not a crash", async () => {
    const { run, failing } = setup();
    failing.add("*");
    const res = await run({ taste: three });
    expect(res).toMatchObject({ status: "error", items: [] });
  });

  test("responses with missing fields are skipped or tolerated", async () => {
    const { api } = makeApi(CATALOG, { discover: DISCOVER });
    const odd = {
      detail: async (type, id, config) => {
        const d = await api.detail(type, id, config);
        if (id === 11) return { id: 11 }; // nothing but an id
        if (id === 12) return null;
        if (id === 18) return "<html>bad gateway</html>";
        return d;
      },
      discover: async () => ({ results: [null, { id: null }, { title: "no id" }, { id: 90 }] }),
    };
    const res = await recommend({ api: odd, taste: three, now: NOW });
    expect(res.status).toBe("ok");
    expect(res.items.length).toBeGreaterThan(3);
  });

  test("an aborted run returns nothing and caches nothing", async () => {
    const { run, cache } = setup();
    const controller = new AbortController();
    controller.abort();
    const res = await run({ taste: three, signal: controller.signal });
    expect(res).toMatchObject({ status: "aborted", items: [] });
    expect(await cache.get("result")).toBe(null);
  });
});

describe("caches", () => {
  test("a broken cache makes the engine slower, not wrong", async () => {
    const broken = { get: async () => { throw new Error("blocked"); }, set: async () => { throw new Error("quota"); }, delete: async () => {} };
    const kit = makeApi(CATALOG, { discover: DISCOVER });
    const res = await recommend({ api: kit.api, taste: three, now: NOW, cache: broken });
    expect(res.status).toBe("ok");
  });

  test("corrupt cache entries are ignored", async () => {
    const { run, cache, calls } = setup();
    await cache.set("result", "garbage");
    await cache.set("f:movie:1", { at: NOW, data: null });
    await cache.set("f:tv:2", { at: "yesterday", data: {} });
    await cache.set("f:movie:3", 42);
    const res = await run({ taste: three });
    expect(res.status).toBe("ok");
    expect(calls.detail.filter((c) => [1, 2, 3].includes(c.id))).toHaveLength(3);
  });

  test("entries expire, and entries from the future are not trusted", async () => {
    const cache = createMemoryCache();
    await put(cache, "k", { a: 1 }, NOW);
    expect(await readFresh(cache, "k", DAY, NOW + DAY - 1)).toEqual({ a: 1 });
    expect(await readFresh(cache, "k", DAY, NOW + DAY + 1)).toBe(null);
    expect(await readFresh(cache, "k", DAY, NOW - DAY)).toBe(null);
    expect(await readFresh(cache, "missing", DAY, NOW)).toBe(null);
  });

  test("without IndexedDB, or with one that throws, the cache falls back to memory", async () => {
    for (const idb of [null, { open: () => { throw new Error("SecurityError"); } }]) {
      const cache = createIdbCache(idb);
      await cache.set("k", { at: 1, data: 2 });
      expect(await cache.get("k")).toEqual({ at: 1, data: 2 });
      await cache.delete("k");
      expect(await cache.get("k")).toBe(null);
    }
  });

  test("an IndexedDB whose open request errors also falls back", async () => {
    const idb = { open: () => { const req = {}; setTimeout(() => req.onerror && req.onerror(), 0); return req; } };
    const cache = createIdbCache(idb);
    await cache.set("k", { at: 1, data: 2 });
    expect(await cache.get("k")).toEqual({ at: 1, data: 2 });
  });
});

test("the taste signature ignores drifting weights but not what the signals are", () => {
  const sig = (seeds, exclude = []) => tasteSignature({ seeds, dislikes: [], exclude: new Set(exclude) });
  const s = (key, kind, weight) => ({ key, kind, weight });
  expect(sig([s("movie:1", "liked", 2)])).toBe(sig([s("movie:1", "liked", 1.3)]));
  expect(sig([s("movie:1", "liked", 2)])).not.toBe(sig([s("movie:1", "loved", 3)]));
  expect(sig([s("movie:1", "liked", 2)])).not.toBe(sig([s("movie:1", "liked", 2)], ["movie:9"]));
});

describe("picks from one title", () => {
  test("come from that title only, with the whole taste still excluded", async () => {
    const { run } = setup();
    const res = await run({ taste: [...three, { id: 22, mediaType: "tv", watchedAt: NOW, watchedSource: "auto" }], onlySeed: "tv:2" });
    expect(res.status).toBe("ok");
    expect(res.items.length).toBeGreaterThan(0);
    expect(res.items.every((it) => it.mainSeed.key === "tv:2" && !it.explore)).toBe(true);
    expect(keys(res)).not.toContain("tv:22");
    expect(keys(res)).not.toContain("movie:1");
  });

  test("a title rated Not for me gives no picks, and says why", async () => {
    const { run, calls } = setup();
    const res = await run({ taste: [liked(A), liked(HORROR, NOW, "disliked")], onlySeed: "movie:5" });
    expect(res).toMatchObject({ status: "disliked", items: [] });
    expect(calls.detail.length).toBe(0);
  });

  test("works for a title that no longer counts as a signal", async () => {
    const { run } = setup();
    const res = await run({ resetAt: NOW - DAY, taste: [{ id: 1, mediaType: "movie", title: "Seed Thriller", watchedAt: NOW - 9 * DAY, watchedSource: "auto" }], onlySeed: "movie:1" });
    expect(res.status).toBe("ok");
    expect(keys(res)).toContain("movie:11");
  });

  test("has its own cache entry and never replaces the main list", async () => {
    const { run, calls } = setup();
    const main = await run({ taste: three });
    const one = await run({ taste: three, onlySeed: "movie:3" });
    expect(keys(one)).not.toEqual(keys(main));
    const before = calls.detail.length + calls.discover.length;
    expect(keys(await run({ taste: three }))).toEqual(keys(main));
    expect(keys(await run({ taste: three, onlySeed: "movie:3" }))).toEqual(keys(one));
    expect(calls.detail.length + calls.discover.length).toBe(before);
  });

  test("respects a tighter request budget", async () => {
    const { run } = setup();
    const res = await run({ taste: three, onlySeed: "movie:1", config: { budget: { maxRequests: 3 } } });
    expect(res.stats.requests).toBeLessThanOrEqual(3);
    expect(res.items.length).toBeGreaterThan(0);
  });

  test("an unknown title is a cold result", async () => {
    const { run } = setup();
    expect((await run({ taste: three, onlySeed: "movie:999" })).status).toBe("cold");
  });
});

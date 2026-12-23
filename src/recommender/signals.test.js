import { buildSignals } from "./signals.js";
import { DEFAULT_CONFIG } from "./config.js";
import { NOW, DAY } from "./testKit.js";

const run = (input) => buildSignals({ now: NOW, config: DEFAULT_CONFIG, ...input });
const t = (id, extra) => ({ id, mediaType: "movie", title: `M${id}`, ...extra });
const weightOf = (res, key) => {
  const s = [...res.seeds, ...res.dislikes].find((x) => x.key === key);
  return s ? s.weight : 0;
};

describe("starting weights", () => {
  test("each kind of signal", () => {
    const res = run({
      taste: [
        t(1, { rating: "loved", ratedAt: NOW }),
        t(2, { rating: "liked", ratedAt: NOW }),
        t(3, { watchedAt: NOW, watchedSource: "auto" }),
        t(4, { openCount: 2, lastOpenedAt: NOW }),
        t(5, { rating: "disliked", ratedAt: NOW }),
        { id: 6, mediaType: "tv", title: "S6", openCount: 1, lastOpenedAt: NOW },
      ],
      saved: [{ id: 7, mediaType: "movie", title: "M7", addedAt: NOW }],
      episodes: { 6: { episodes: { S1E1: { watchedAt: NOW }, S1E2: { watchedAt: NOW }, S1E3: { watchedAt: NOW } } } },
    });
    expect(weightOf(res, "movie:1")).toBeCloseTo(3);
    expect(weightOf(res, "movie:2")).toBeCloseTo(2);
    expect(weightOf(res, "movie:3")).toBeCloseTo(1.5);
    expect(weightOf(res, "movie:4")).toBeCloseTo(0.3);
    expect(weightOf(res, "movie:5")).toBeCloseTo(-2.5);
    expect(weightOf(res, "tv:6")).toBeCloseTo(1.5);
    expect(weightOf(res, "movie:7")).toBeCloseTo(0.7);
    expect(res.seeds.map((s) => s.key)).toEqual(["movie:1", "movie:2", "movie:3", "tv:6", "movie:7", "movie:4"]);
    expect(res.dislikes.map((s) => s.key)).toEqual(["movie:5"]);
  });

  test("two episodes are not enough, three are", () => {
    const eps = (n) => ({ 9: { episodes: Object.fromEntries(Array.from({ length: n }, (_, i) => [`S1E${i + 1}`, { watchedAt: NOW }])) } });
    expect(weightOf(run({ episodes: eps(2) }), "tv:9")).toBe(0);
    expect(weightOf(run({ episodes: eps(3) }), "tv:9")).toBeCloseTo(1.5);
  });

  test("an explicit rating overrides the implicit signals", () => {
    const res = run({
      taste: [t(1, { rating: "disliked", ratedAt: NOW, watchedAt: NOW, openCount: 9, lastOpenedAt: NOW })],
      saved: [{ id: 1, mediaType: "movie", addedAt: NOW }],
    });
    expect(weightOf(res, "movie:1")).toBeCloseTo(-2.5);
    expect(res.seeds).toHaveLength(0);
  });

  test("opened but not finished is never a dislike, however old or often", () => {
    const res = run({ taste: [t(1, { openCount: 40, lastOpenedAt: NOW - 400 * DAY })] });
    expect(weightOf(res, "movie:1")).toBeGreaterThan(0);
    expect(res.dislikes).toHaveLength(0);
  });

  test("hidden is neither a like nor a dislike, but it is excluded", () => {
    const res = run({ taste: [t(1, { hidden: true, openCount: 3, lastOpenedAt: NOW })] });
    expect(res.seeds).toHaveLength(0);
    expect(res.dislikes).toHaveLength(0);
    expect(res.exclude.has("movie:1")).toBe(true);
  });
});

describe("decay", () => {
  test("implicit signals halve every 60 days", () => {
    const res = run({ taste: [t(1, { watchedAt: NOW - 60 * DAY, watchedSource: "auto" }), t(2, { watchedAt: NOW - 120 * DAY, watchedSource: "auto" })] });
    expect(weightOf(res, "movie:1")).toBeCloseTo(0.75);
    expect(weightOf(res, "movie:2")).toBeCloseTo(0.375);
  });
  test("ratings halve every 365 days", () => {
    const res = run({ taste: [t(1, { rating: "loved", ratedAt: NOW - 365 * DAY }), t(2, { rating: "disliked", ratedAt: NOW - 365 * DAY })] });
    expect(weightOf(res, "movie:1")).toBeCloseTo(1.5);
    expect(weightOf(res, "movie:2")).toBeCloseTo(-1.25);
  });
  test("a recent watch outweighs an old one", () => {
    const res = run({ taste: [t(1, { watchedAt: NOW - 200 * DAY, watchedSource: "auto" }), t(2, { watchedAt: NOW - DAY, watchedSource: "auto" })] });
    expect(res.seeds[0].key).toBe("movie:2");
  });
});

describe("bulk marking", () => {
  const sameDay = (n, extra = {}) => Array.from({ length: n }, (_, i) => t(100 + i, { watchedAt: NOW - i * 1000, watchedSource: "manual", ...extra }));
  const total = (res) => res.seeds.reduce((s, x) => s + x.weight, 0);

  test("20 manual marks on one day weigh as much as 5", () => {
    expect(total(run({ taste: sameDay(20) }))).toBeCloseTo(total(run({ taste: sameDay(5) })), 3);
    expect(total(run({ taste: sameDay(5) }))).toBeCloseTo(7.5, 2);
  });
  test("rated titles are not capped", () => {
    const res = run({ taste: sameDay(20, { rating: "liked", ratedAt: NOW }) });
    expect(total(res)).toBeCloseTo(40, 3);
  });
  test("auto marks and marks on other days are not capped", () => {
    expect(total(run({ taste: sameDay(20, { watchedSource: "auto" }) }))).toBeCloseTo(30, 2);
    const spread = Array.from({ length: 8 }, (_, i) => t(200 + i, { watchedAt: NOW - i * DAY, watchedSource: "manual" }));
    expect(run({ taste: spread }).seeds[0].weight).toBeCloseTo(1.5, 1);
  });
});

describe("reset recommendations", () => {
  test("titles watched before the reset stay excluded but are no longer signals", () => {
    const resetAt = NOW - DAY;
    const res = run({
      resetAt,
      taste: [
        t(1, { watchedAt: NOW - 5 * DAY, watchedSource: "auto" }),
        t(2, { watchedAt: NOW, watchedSource: "auto" }),
        t(3, { watchedAt: NOW - 5 * DAY, watchedSource: "auto", rating: "loved", ratedAt: NOW }),
      ],
      episodes: { 9: { episodes: { S1E1: { watchedAt: NOW - 9 * DAY }, S1E2: { watchedAt: NOW - 9 * DAY }, S1E3: { watchedAt: NOW - 9 * DAY } } } },
    });
    expect(res.seeds.map((s) => s.key)).toEqual(["movie:3", "movie:2"]);
    expect(res.exclude.has("movie:1")).toBe(true);
    expect(res.exclude.has("tv:9")).toBe(true);
  });
});

describe("exclusions", () => {
  test("watched, rated, hidden, saved, in progress", () => {
    const res = run({
      taste: [t(1, { watchedAt: NOW }), t(2, { rating: "liked", ratedAt: NOW }), t(3, { hidden: true }), t(4, { openCount: 1, lastOpenedAt: NOW })],
      saved: [{ id: 5, mediaType: "tv", addedAt: NOW }],
      continueList: [{ id: 6, mediaType: "movie" }],
      episodes: { 7: { episodes: { S1E1: { watchedAt: NOW } } } },
    });
    for (const k of ["movie:1", "movie:2", "movie:3", "tv:5", "movie:6", "tv:7"]) expect(res.exclude.has(k)).toBe(true);
    // Opened once and left: not excluded by that alone.
    expect(res.exclude.has("movie:4")).toBe(false);
  });

  test("bad input does not throw", () => {
    expect(() => run({ taste: [null, {}, { id: "x", mediaType: "movie" }, { id: 1, mediaType: "book" }], saved: [null], continueList: [undefined], episodes: { abc: null, 5: { episodes: null } } })).not.toThrow();
    expect(run({}).seeds).toEqual([]);
  });
});

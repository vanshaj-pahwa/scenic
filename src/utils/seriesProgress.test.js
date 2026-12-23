let tasteHistory, watchedEpisodes, continueWatching, sp;
const load = () => {
  jest.resetModules();
  ({ tasteHistory } = require("./tasteHistory"));
  ({ watchedEpisodes } = require("./watchedEpisodes"));
  ({ continueWatching } = require("./continueWatching"));
  sp = require("./seriesProgress");
};

beforeEach(() => {
  localStorage.clear();
  jest.restoreAllMocks();
  load();
});

// A two-season show: 3 episodes, then 2 aired of 3, plus specials.
const detail = (over = {}) => ({
  id: 77,
  name: "Kohrra",
  poster_path: "/k.jpg",
  seasons: [
    { season_number: 0, episode_count: 4 },
    { season_number: 1, episode_count: 3 },
    { season_number: 2, episode_count: 3 },
  ],
  last_episode_to_air: { season_number: 2, episode_number: 2 },
  next_episode_to_air: { season_number: 2, episode_number: 3 },
  ...over,
});
const finished = () => detail({ last_episode_to_air: { season_number: 2, episode_number: 3 }, next_episode_to_air: null });
const mark = (s, e, source) => watchedEpisodes.markWatched("77", s, e, source ? { source } : {});
const markAllAired = () => { mark(1, 1); mark(1, 2); mark(1, 3); mark(2, 1); };

describe("airedInfoFromDetail", () => {
  test("ignores season 0 and the unaired finale", () => {
    expect(sp.airedInfoFromDetail(detail())).toEqual({ count: 5, lastSeason: 2, lastEpisode: 2 });
  });
  test("a finished show counts every regular episode", () => {
    expect(sp.airedInfoFromDetail(finished())).toEqual({ count: 6, lastSeason: 2, lastEpisode: 3 });
  });
  test("when the latest thing aired was a special, works back from what is next", () => {
    const d = detail({ last_episode_to_air: { season_number: 0, episode_number: 4 } });
    expect(sp.airedInfoFromDetail(d)).toEqual({ count: 5, lastSeason: 2, lastEpisode: 2 });
    const d2 = detail({
      last_episode_to_air: { season_number: 0, episode_number: 4 },
      next_episode_to_air: { season_number: 2, episode_number: 1 },
    });
    expect(sp.airedInfoFromDetail(d2)).toEqual({ count: 3, lastSeason: 1, lastEpisode: 3 });
  });
  test("nothing aired, or missing fields", () => {
    expect(sp.airedInfoFromDetail(detail({ last_episode_to_air: null, next_episode_to_air: null }))).toBe(null);
    expect(sp.airedInfoFromDetail({})).toBe(null);
    expect(sp.airedInfoFromDetail(null)).toBe(null);
    expect(sp.airedInfoFromDetail({ seasons: [{ season_number: 0, episode_count: 2 }] })).toBe(null);
  });
});

describe("series completion", () => {
  beforeEach(() => {
    sp.rememberSeries(detail());
    tasteHistory.recordOpen({ id: 77, mediaType: "tv", title: "Kohrra" });
  });

  test("opening the last aired episode never completes the series", () => {
    markAllAired();
    mark(2, 2); // opened only
    expect(sp.evaluateSeries(77)).toBe(false);
    expect(tasteHistory.isWatched("tv", 77)).toBe(false);
  });

  test("the last aired episode played to the end completes it", () => {
    markAllAired();
    mark(2, 2);
    mark(2, 2, "player");
    expect(sp.evaluateSeries(77)).toBe(true);
    expect(tasteHistory.get("tv", 77)).toMatchObject({ watchedSource: "auto", airedAtWatch: 5, ask: "rate" });
  });

  test("the unaired finale is not needed", () => {
    markAllAired();
    mark(2, 2, "player");
    expect(sp.evaluateSeries(77)).toBe(true);
    expect(watchedEpisodes.isWatched("77", 2, 3)).toBe(false);
  });

  test("season 0 episodes do not count towards completion", () => {
    mark(0, 1); mark(0, 2); mark(0, 3); mark(0, 4);
    mark(1, 1);
    mark(2, 2, "player");
    expect(sp.evaluateSeries(77)).toBe(false);
    // And they are not needed either.
    mark(1, 2); mark(1, 3); mark(2, 1);
    expect(sp.evaluateSeries(77)).toBe(true);
  });

  test("a gap earlier in the series blocks completion", () => {
    mark(1, 1); mark(1, 3); mark(2, 1);
    mark(2, 2, "player");
    expect(sp.evaluateSeries(77)).toBe(false);
    mark(1, 2); // opening the missing one fills the gap
    expect(sp.evaluateSeries(77)).toBe(true);
  });

  test("the episode chip: a plain toggle whose tick counts as the user's word", () => {
    markAllAired();
    mark(2, 2); // opened
    // First tap on an opened finale unmarks it, second marks it for real.
    expect(watchedEpisodes.toggle("77", 2, 2)).toBe(false);
    expect(sp.evaluateSeries(77)).toBe(false);
    expect(watchedEpisodes.toggle("77", 2, 2)).toBe(true);
    expect(sp.evaluateSeries(77)).toBe(true);
  });

  test("a source is never downgraded by re-marking on open", () => {
    mark(2, 2, "player");
    mark(2, 2); // the modal-open effect marks again
    expect(watchedEpisodes.getSeries("77").S2E2.source).toBe("player");
    mark(2, 2, "manual");
    mark(2, 2, "player");
    expect(watchedEpisodes.getSeries("77").S2E2.source).toBe("manual");
  });

  test("records without a source count as open", () => {
    localStorage.setItem("scenic:watched-episodes", JSON.stringify({
      77: { episodes: { S1E1: { watchedAt: 1 }, S1E2: { watchedAt: 1 }, S1E3: { watchedAt: 1 }, S2E1: { watchedAt: 1 }, S2E2: { watchedAt: 1 } } },
    }));
    expect(sp.evaluateSeries(77)).toBe(false);
  });

  test("completing removes it from Continue Watching", () => {
    continueWatching.track({ id: 77, mediaType: "tv", title: "Kohrra" });
    markAllAired();
    mark(2, 2, "player");
    sp.evaluateSeries(77);
    expect(continueWatching.getAll()).toHaveLength(0);
  });

  test("unmarking an episode means the series is no longer watched", () => {
    markAllAired();
    mark(2, 2, "player");
    sp.evaluateSeries(77);
    watchedEpisodes.toggle("77", 1, 2);
    sp.onEpisodeUnmarked(77);
    expect(tasteHistory.isWatched("tv", 77)).toBe(false);
  });

  test("a new season: stays in history, completes again when the new episodes are done", () => {
    markAllAired();
    mark(2, 2, "player");
    sp.evaluateSeries(77);
    const first = tasteHistory.get("tv", 77).watchedAt;

    // The finale airs. Nothing changes until the user watches it.
    sp.rememberSeries(finished());
    expect(sp.evaluateSeries(77)).toBe(false);
    expect(tasteHistory.isWatched("tv", 77)).toBe(true);

    // Starting it puts the series back in Continue Watching (as Detail does).
    continueWatching.track({ id: 77, mediaType: "tv", title: "Kohrra" });
    mark(2, 3);
    expect(sp.evaluateSeries(77)).toBe(false);
    expect(tasteHistory.get("tv", 77).watchedAt).toBe(first);
    expect(continueWatching.getAll()).toHaveLength(1);

    mark(2, 3, "player");
    expect(sp.evaluateSeries(77)).toBe(true);
    expect(tasteHistory.get("tv", 77).airedAtWatch).toBe(6);
    expect(continueWatching.getAll()).toHaveLength(0);
    // Already complete: evaluating again does nothing.
    expect(sp.evaluateSeries(77)).toBe(false);
  });

  test("unknown series never complete", () => {
    expect(sp.evaluateSeries(999)).toBe(false);
  });
});

describe("embed finish question for a series", () => {
  beforeEach(() => {
    sp.rememberSeries(detail());
    tasteHistory.recordOpen({ id: 77, mediaType: "tv", title: "Kohrra" });
  });

  test("asked only on the last aired episode with everything else marked", () => {
    mark(1, 1); mark(1, 2);
    expect(sp.queueSeriesFinishQuestion(77, 1, 2)).toBe(false);
    mark(1, 3); mark(2, 1); mark(2, 2);
    expect(sp.queueSeriesFinishQuestion(77, 2, 1)).toBe(false);
    expect(sp.queueSeriesFinishQuestion(77, 2, 2)).toBe(true);
    expect(tasteHistory.getPendingAsk()).toMatchObject({ id: 77, ask: "finish", askCtx: { season: 2, episode: 2, airedCount: 5 } });
  });

  test("not asked with gaps, or when it is already complete", () => {
    mark(1, 1); mark(2, 2);
    expect(sp.queueSeriesFinishQuestion(77, 2, 2)).toBe(false);
    mark(1, 2); mark(1, 3); mark(2, 1); mark(2, 2, "manual");
    expect(sp.queueSeriesFinishQuestion(77, 2, 2)).toBe(false);
  });
});

describe("new episodes check", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const now = 100 * DAY;
  const watchShow = (id, airedCount, at = 1) =>
    tasteHistory.markWatched({ id, mediaType: "tv", title: `Show ${id}` }, { airedCount, at, source: "auto" });

  test("flags a series that aired more since it was watched", async () => {
    watchShow(77, 5);
    watchShow(78, 6);
    const api = { detail: jest.fn(async (t, id) => ({ ...finished(), id })) };
    const res = await sp.checkNewEpisodes({ api, now });
    expect(res).toEqual({ checked: 2, flagged: 1 });
    expect(tasteHistory.get("tv", 77).newEpisodes).toBe(true);
    expect(tasteHistory.get("tv", 78).newEpisodes).toBeUndefined();
    // Still in the watch history.
    expect(tasteHistory.isWatched("tv", 77)).toBe(true);
  });

  test("each series at most once a day", async () => {
    watchShow(77, 5);
    const api = { detail: jest.fn(async () => finished()) };
    await sp.checkNewEpisodes({ api, now });
    await sp.checkNewEpisodes({ api, now: now + DAY - 1 });
    expect(api.detail).toHaveBeenCalledTimes(1);
    await sp.checkNewEpisodes({ api, now: now + DAY });
    expect(api.detail).toHaveBeenCalledTimes(2);
  });

  test("at most 10 requests per visit, five at a time, movies skipped", async () => {
    for (let i = 1; i <= 14; i++) watchShow(i, 5);
    tasteHistory.markWatched({ id: 500, mediaType: "movie", title: "M" }, { at: 1 });
    let active = 0;
    let peak = 0;
    const api = {
      detail: jest.fn(async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 1));
        active -= 1;
        return finished();
      }),
    };
    await sp.checkNewEpisodes({ api, now });
    expect(api.detail).toHaveBeenCalledTimes(10);
    expect(peak).toBeLessThanOrEqual(5);
    // The remaining four get their turn on the next visit.
    await sp.checkNewEpisodes({ api, now });
    expect(api.detail).toHaveBeenCalledTimes(14);
  });

  test("a failed request is retried later and does not stop the others", async () => {
    watchShow(77, 5);
    watchShow(78, 5);
    const api = { detail: jest.fn(async (t, id) => { if (id === 77) throw new Error("network"); return finished(); }) };
    const res = await sp.checkNewEpisodes({ api, now });
    expect(res).toEqual({ checked: 1, flagged: 1 });
    expect(tasteHistory.get("tv", 77).airedCheckedAt).toBeUndefined();
    expect(tasteHistory.get("tv", 78).newEpisodes).toBe(true);
  });

  test("a series marked from a card gets its baseline without a badge", async () => {
    tasteHistory.markWatched({ id: 77, mediaType: "tv", title: "Kohrra" }, { at: 1 });
    await sp.checkNewEpisodes({ api: { detail: async () => detail() }, now });
    expect(tasteHistory.get("tv", 77)).toMatchObject({ airedAtWatch: 5 });
    expect(tasteHistory.get("tv", 77).newEpisodes).toBeUndefined();
  });
});

describe("marking a season", () => {
  beforeEach(() => {
    sp.rememberSeries(detail());
    tasteHistory.recordOpen({ id: 77, mediaType: "tv", title: "Kohrra" });
  });
  const season1 = [1, 2, 3].map((episode) => ({ episode, episodeName: `E${episode}` }));

  test("one write marks every episode as the user's word, keeping stronger sources", () => {
    mark(1, 2, "player");
    watchedEpisodes.markMany("77", 1, season1, "manual");
    const eps = watchedEpisodes.getSeries("77");
    expect(Object.keys(eps).sort()).toEqual(["S1E1", "S1E2", "S1E3"]);
    expect(eps.S1E1).toMatchObject({ source: "manual", episodeName: "E1" });
    expect(eps.S1E2.source).toBe("manual");
  });

  test("a finished first season does not complete a series with more aired episodes", () => {
    watchedEpisodes.markMany("77", 1, season1, "manual");
    expect(sp.evaluateSeries(77)).toBe(false);
    expect(tasteHistory.isWatched("tv", 77)).toBe(false);
  });

  test("marking the last aired season as well completes the series", () => {
    watchedEpisodes.markMany("77", 1, season1, "manual");
    watchedEpisodes.markMany("77", 2, [{ episode: 1 }, { episode: 2 }], "manual");
    expect(sp.evaluateSeries(77)).toBe(true);
    expect(tasteHistory.get("tv", 77).airedAtWatch).toBe(5);
  });

  test("a season can be cleared and put back without touching other seasons", () => {
    mark(2, 1);
    watchedEpisodes.markMany("77", 1, season1, "manual");
    const before = watchedEpisodes.getSeasonRecords("77", 1);
    watchedEpisodes.setSeasonRecords("77", 1, {});
    expect(Object.keys(watchedEpisodes.getSeries("77"))).toEqual(["S2E1"]);
    watchedEpisodes.setSeasonRecords("77", 1, before);
    expect(Object.keys(watchedEpisodes.getSeries("77")).sort()).toEqual(["S1E1", "S1E2", "S1E3", "S2E1"]);
  });

  test("season 10 is not confused with season 1", () => {
    watchedEpisodes.markMany("77", 10, [{ episode: 1 }], "manual");
    watchedEpisodes.markMany("77", 1, season1, "manual");
    expect(Object.keys(watchedEpisodes.getSeasonRecords("77", 1)).sort()).toEqual(["S1E1", "S1E2", "S1E3"]);
    watchedEpisodes.setSeasonRecords("77", 1, {});
    expect(Object.keys(watchedEpisodes.getSeries("77"))).toEqual(["S10E1"]);
  });
});

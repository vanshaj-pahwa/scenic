let tasteHistory, watchedEpisodes, continueWatching, watchlist, playbackProgress, actions;
const load = () => {
  jest.resetModules();
  ({ tasteHistory } = require("./tasteHistory"));
  ({ watchedEpisodes } = require("./watchedEpisodes"));
  ({ continueWatching } = require("./continueWatching"));
  ({ watchlist } = require("./watchlist"));
  ({ playbackProgress } = require("./playbackProgress"));
  actions = require("./watchedActions");
};

beforeEach(() => {
  localStorage.clear();
  jest.restoreAllMocks();
  load();
});

const cwIds = () => continueWatching.getAll().map((e) => `${e.mediaType}:${e.id}`);
const wlIds = () => watchlist.getAll().map((e) => `${e.mediaType}:${e.id}`);
const m = (id) => ({ id, mediaType: "movie", title: `Movie ${id}`, posterPath: `/m${id}.jpg` });

// Three titles in each list, with the target in the middle of both.
const seed = () => {
  [m(3), m(2), m(1)].forEach((e) => continueWatching.track(e));
  [m(6), m(2), m(5)].forEach((e) => watchlist.add(e));
  playbackProgress.save("movie:2", 1200, 6000, [[0, 1200]]);
  tasteHistory.recordOpen(m(2));
};

describe("marking a title watched", () => {
  test("removes it from Continue Watching and My List and clears its resume position", () => {
    seed();
    actions.markTitleWatched(m(2));
    expect(tasteHistory.get("movie", 2)).toMatchObject({ watchedSource: "manual", title: "Movie 2" });
    expect(cwIds()).toEqual(["movie:1", "movie:3"]);
    expect(wlIds()).toEqual(["movie:5", "movie:6"]);
    expect(playbackProgress.get("movie:2")).toBe(null);
  });

  test("Undo restores all three stores, in position, with the resume time", () => {
    seed();
    const cwBefore = continueWatching.getAll();
    const wlBefore = watchlist.getAll();
    const progressBefore = playbackProgress.get("movie:2");
    actions.markTitleWatched(m(2));
    expect(actions.undoMarkWatched("movie", 2)).toBe(true);
    expect(continueWatching.getAll()).toEqual(cwBefore);
    expect(watchlist.getAll()).toEqual(wlBefore);
    expect(playbackProgress.get("movie:2")).toEqual(progressBefore);
    expect(tasteHistory.isWatched("movie", 2)).toBe(false);
    // The opens that came before are still known (one imported from
    // Continue Watching, one recorded).
    expect(tasteHistory.get("movie", 2).openCount).toBe(2);
  });

  test("a movie and a series with the same id do not disturb each other", () => {
    const tv = { id: 2, mediaType: "tv", title: "Show 2" };
    seed();
    continueWatching.track(tv);
    watchlist.add(tv);
    playbackProgress.save("tv:2:S1E1", 300, 1800);
    actions.markTitleWatched(m(2));
    expect(cwIds()).toContain("tv:2");
    expect(wlIds()).toContain("tv:2");
    expect(playbackProgress.get("tv:2:S1E1")).not.toBe(null);
    expect(tasteHistory.isWatched("tv", 2)).toBe(false);
  });

  test("a series clears and restores every episode's resume position", () => {
    const tv = { id: 9, mediaType: "tv", title: "Show 9" };
    playbackProgress.save("tv:9:S1E1", 300, 1800);
    playbackProgress.save("tv:9:S1E2", 100, 1800);
    playbackProgress.save("tv:90:S1E1", 50, 1800);
    actions.markTitleWatched(tv, { airedCount: 8 });
    expect(Object.keys(playbackProgress.entriesFor("tv", 9))).toHaveLength(0);
    expect(playbackProgress.get("tv:90:S1E1")).not.toBe(null);
    // No episode records are invented for a whole-series mark.
    expect(watchedEpisodes.getSeries("9")).toEqual({});
    actions.undoMarkWatched("tv", 9);
    expect(Object.keys(playbackProgress.entriesFor("tv", 9))).toHaveLength(2);
  });

  test("the player keeps the resume position until it closes", () => {
    seed();
    actions.markTitleWatched(m(2), { source: "auto", keepResume: true });
    expect(playbackProgress.get("movie:2")).not.toBe(null);
    expect(tasteHistory.get("movie", 2).watchedSource).toBe("auto");
  });

  test("Undo on a re-watch goes back to the earlier watched state", () => {
    // Undo snapshots expire after a day, so use current times.
    const now = Date.now();
    tasteHistory.markWatched(m(2), { at: now - 5000, source: "auto" });
    continueWatching.track(m(2));
    actions.markTitleWatched(m(2), { at: now });
    actions.undoMarkWatched("movie", 2);
    expect(tasteHistory.get("movie", 2)).toMatchObject({ watchedAt: now - 5000, watchedSource: "auto" });
    expect(cwIds()).toEqual(["movie:2"]);
  });
});

describe("Undo with a second tab open", () => {
  test("keeps a newer resume position written by the other tab", () => {
    seed();
    jest.spyOn(Date, "now").mockReturnValue(10000);
    actions.markTitleWatched(m(2), { at: 10000 });
    // Meanwhile the other tab keeps playing and saves a later position.
    Date.now.mockReturnValue(20000);
    playbackProgress.save("movie:2", 4000, 6000);
    actions.undoMarkWatched("movie", 2);
    expect(playbackProgress.get("movie:2").time).toBe(4000);
  });

  test("keeps the other tab's copy when the title was saved or opened again", () => {
    seed();
    actions.markTitleWatched(m(2));
    watchlist.add({ ...m(2), title: "Saved again" });
    continueWatching.track({ ...m(2), title: "Opened again" });
    actions.undoMarkWatched("movie", 2);
    expect(watchlist.getAll().filter((e) => e.id === 2)).toHaveLength(1);
    expect(watchlist.getAll()[0].title).toBe("Saved again");
    expect(continueWatching.getAll().filter((e) => e.id === 2)).toHaveLength(1);
    expect(continueWatching.getAll()[0].title).toBe("Opened again");
  });

  test("does not undo a newer mark made in the other tab", () => {
    seed();
    const now = Date.now();
    actions.markTitleWatched(m(2), { at: now - 5000 });
    const raw = JSON.parse(localStorage.getItem("scenic:taste"));
    raw.titles["movie:2"].watchedAt = now; // re-marked elsewhere, same snapshot
    localStorage.setItem("scenic:taste", JSON.stringify(raw));
    expect(actions.undoMarkWatched("movie", 2)).toBe(false);
    expect(tasteHistory.isWatched("movie", 2)).toBe(true);
  });

  test("positions clamp when the lists shrank in the other tab", () => {
    seed();
    actions.markTitleWatched(m(2));
    continueWatching.clear();
    actions.undoMarkWatched("movie", 2);
    expect(cwIds()).toEqual(["movie:2"]);
  });
});

describe("finish question", () => {
  test("only for opened, unwatched titles", () => {
    expect(actions.queueFinishQuestion("movie", 2)).toBe(false); // never opened
    tasteHistory.recordOpen(m(2));
    expect(actions.queueFinishQuestion("movie", 2)).toBe(true);
    actions.markTitleWatched(m(3));
    expect(actions.queueFinishQuestion("movie", 3)).toBe(false);
  });

  test("Yes, finished: watched as manual, then asks how it was", () => {
    seed();
    actions.queueFinishQuestion("movie", 2);
    actions.answerFinished("movie", 2);
    expect(tasteHistory.get("movie", 2)).toMatchObject({ watchedSource: "manual", ask: "rate" });
    expect(cwIds()).not.toContain("movie:2");
    actions.answerRating("movie", 2, "loved");
    expect(tasteHistory.get("movie", 2)).toMatchObject({ rating: "loved" });
    expect(tasteHistory.getPendingAsk()).toBe(null);
  });

  test("Not yet: nothing is marked, and it is not asked again until reopened", () => {
    seed();
    actions.queueFinishQuestion("movie", 2);
    actions.answerNotYet("movie", 2);
    expect(tasteHistory.isWatched("movie", 2)).toBe(false);
    expect(cwIds()).toContain("movie:2");
    expect(actions.queueFinishQuestion("movie", 2)).toBe(false);
    tasteHistory.recordOpen(m(2));
    expect(actions.queueFinishQuestion("movie", 2)).toBe(true);
  });

  test("skipping the rating keeps it watched and unrated", () => {
    seed();
    actions.queueFinishQuestion("movie", 2);
    actions.answerFinished("movie", 2);
    actions.answerRating("movie", 2, null);
    expect(tasteHistory.get("movie", 2)).toMatchObject({ rating: null });
    expect(tasteHistory.isWatched("movie", 2)).toBe(true);
  });

  test("Yes on a series sets the last aired episode to manual, and Undo puts it back", () => {
    const tv = { id: 9, mediaType: "tv", title: "Show 9" };
    continueWatching.track(tv);
    tasteHistory.recordOpen(tv);
    watchedEpisodes.markWatched("9", 1, 8, { episodeName: "Finale" });
    actions.queueFinishQuestion("tv", 9, { season: 1, episode: 8, airedCount: 8 });
    actions.answerFinished("tv", 9);
    expect(watchedEpisodes.getSeries("9").S1E8.source).toBe("manual");
    expect(tasteHistory.get("tv", 9)).toMatchObject({ watchedSource: "manual", airedAtWatch: 8 });
    actions.undoMarkWatched("tv", 9);
    expect(tasteHistory.isWatched("tv", 9)).toBe(false);
    expect(watchedEpisodes.getSeries("9").S1E8).toMatchObject({ source: "open", episodeName: "Finale" });
    expect(cwIds()).toEqual(["tv:9"]);
  });
});

test("an undo snapshot expires after a day; Undo then just unmarks", () => {
  seed();
  const dayAgo = Date.now() - 25 * 60 * 60 * 1000;
  actions.markTitleWatched(m(2), { at: dayAgo });
  expect(tasteHistory.get("movie", 2).undo).toBeUndefined();
  expect(actions.undoMarkWatched("movie", 2)).toBe(true);
  expect(tasteHistory.isWatched("movie", 2)).toBe(false);
  expect(cwIds()).not.toContain("movie:2");
});

describe("ratings and removal", () => {
  test("Undo right after marking clears a rating given in that flow", () => {
    seed();
    actions.markTitleWatched(m(2));
    tasteHistory.setRating(m(2), "loved");
    actions.undoMarkWatched("movie", 2);
    expect(tasteHistory.get("movie", 2)).toMatchObject({ watchedAt: null, rating: null, ratedAt: null });
  });

  test("Undo goes back to a rating that was there before the mark", () => {
    seed();
    tasteHistory.setRating(m(2), "liked", 12345);
    actions.markTitleWatched(m(2));
    tasteHistory.setRating(m(2), "disliked");
    actions.undoMarkWatched("movie", 2);
    expect(tasteHistory.get("movie", 2)).toMatchObject({ watchedAt: null, rating: "liked", ratedAt: 12345 });
  });

  test("Remove from Watched clears the rating; restoring brings both back", () => {
    const at = Date.now() - 60000;
    tasteHistory.markWatched(m(2), { at, source: "auto" });
    tasteHistory.setRating(m(2), "loved", at + 5);
    const token = actions.removeFromWatched("movie", 2);
    expect(tasteHistory.isWatched("movie", 2)).toBe(false);
    expect(tasteHistory.get("movie", 2)).toBe(null); // no rating left behind
    actions.restoreWatched(token);
    expect(tasteHistory.get("movie", 2)).toMatchObject({ watchedAt: at, watchedSource: "auto", rating: "loved", ratedAt: at + 5 });
  });

  test("removing does not touch My List or Continue Watching", () => {
    seed();
    tasteHistory.markWatched(m(9), { at: Date.now() });
    actions.removeFromWatched("movie", 9);
    expect(cwIds()).toHaveLength(3);
    expect(wlIds()).toHaveLength(3);
    expect(actions.removeFromWatched("movie", 9)).toBe(null);
  });
});

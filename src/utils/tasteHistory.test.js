const KEY = "scenic:taste";
const stored = () => JSON.parse(localStorage.getItem(KEY));

// Fresh module state (the in-memory fallback) for every test.
let tasteHistory;
let MAX_TITLES;
const load = () => {
  jest.resetModules();
  ({ tasteHistory, MAX_TITLES } = require("./tasteHistory"));
};

beforeEach(() => {
  localStorage.clear();
  jest.restoreAllMocks();
  load();
});

const movie = (id, extra = {}) => ({ id, mediaType: "movie", title: `Movie ${id}`, posterPath: `/m${id}.jpg`, ...extra });
const show = (id, extra = {}) => ({ id, mediaType: "tv", title: `Show ${id}`, posterPath: `/t${id}.jpg`, ...extra });

describe("watched state", () => {
  test("mark, read back, unmark", () => {
    tasteHistory.markWatched(movie(1), { source: "manual", at: 1000 });
    expect(tasteHistory.isWatched("movie", 1)).toBe(true);
    const e = tasteHistory.get("movie", 1);
    expect(e).toMatchObject({ watchedAt: 1000, watchedSource: "manual", title: "Movie 1", airedAtWatch: null });
    tasteHistory.unmarkWatched("movie", 1);
    expect(tasteHistory.isWatched("movie", 1)).toBe(false);
    // Nothing else is known about it, so the entry is gone.
    expect(tasteHistory.get("movie", 1)).toBe(null);
  });

  test("a movie and a series with the same id are separate titles", () => {
    tasteHistory.markWatched(movie(550), { at: 1 });
    expect(tasteHistory.isWatched("movie", 550)).toBe(true);
    expect(tasteHistory.isWatched("tv", 550)).toBe(false);
    tasteHistory.markWatched(show(550), { at: 2, airedCount: 8 });
    tasteHistory.setRating(show(550), "loved");
    expect(tasteHistory.get("movie", 550).rating).toBe(null);
    expect(tasteHistory.get("tv", 550)).toMatchObject({ rating: "loved", airedAtWatch: 8 });
    tasteHistory.unmarkWatched("movie", 550);
    expect(tasteHistory.isWatched("tv", 550)).toBe(true);
  });

  test("string and number ids are the same title", () => {
    tasteHistory.markWatched(movie("42"), { at: 1 });
    expect(tasteHistory.isWatched("movie", 42)).toBe(true);
    expect(tasteHistory.getAll()).toHaveLength(1);
  });

  test("getWatched is newest first", () => {
    tasteHistory.markWatched(movie(1), { at: 100 });
    tasteHistory.markWatched(movie(2), { at: 300 });
    tasteHistory.markWatched(show(3), { at: 200 });
    expect(tasteHistory.getWatched().map((e) => e.id)).toEqual([2, 3, 1]);
  });

  test("opens are counted and never mark anything watched", () => {
    tasteHistory.recordOpen(movie(7));
    tasteHistory.recordOpen(movie(7));
    const e = tasteHistory.get("movie", 7);
    expect(e.openCount).toBe(2);
    expect(e.watchedAt).toBe(null);
    expect(e.rating).toBe(null);
  });

  test("ratings toggle off with null, and reject unknown values", () => {
    tasteHistory.recordOpen(movie(7));
    tasteHistory.setRating(movie(7), "liked");
    expect(tasteHistory.get("movie", 7).rating).toBe("liked");
    tasteHistory.setRating(movie(7), "amazing");
    expect(tasteHistory.get("movie", 7).rating).toBe(null);
  });

  test("hidden is not a dislike", () => {
    tasteHistory.setHidden(movie(9), true);
    expect(tasteHistory.get("movie", 9)).toMatchObject({ hidden: true, rating: null });
  });
});

describe("cap", () => {
  test("drops the oldest opened-only titles first and never watched, rated or hidden ones", () => {
    const titles = {};
    const add = (e) => { titles[`${e.mediaType}:${e.id}`] = e; };
    for (let i = 1; i <= MAX_TITLES; i++) add({ ...movie(i), openCount: 1, lastOpenedAt: i });
    // The three oldest carry a real signal.
    titles["movie:1"].watchedAt = 5; titles["movie:1"].watchedSource = "auto";
    titles["movie:2"].rating = "disliked"; titles["movie:2"].ratedAt = 5;
    titles["movie:3"].hidden = true;
    localStorage.setItem(KEY, JSON.stringify({ v: 1, imported: true, settings: {}, titles }));
    load();
    for (let i = 1; i <= 10; i++) tasteHistory.recordOpen(show(i));
    const all = tasteHistory.getAll();
    expect(all).toHaveLength(MAX_TITLES);
    expect(tasteHistory.get("movie", 1).watchedAt).toBe(5);
    expect(tasteHistory.get("movie", 2).rating).toBe("disliked");
    expect(tasteHistory.get("movie", 3).hidden).toBe(true);
    // Oldest unprotected ones (4..13) went; newer ones stayed.
    expect(tasteHistory.get("movie", 4)).toBe(null);
    expect(tasteHistory.get("movie", 13)).toBe(null);
    expect(tasteHistory.get("movie", 14)).not.toBe(null);
    expect(tasteHistory.get("tv", 10)).not.toBe(null);
  });

  test("goes over the cap before dropping a watched title", () => {
    const titles = {};
    for (let i = 1; i <= MAX_TITLES; i++) {
      titles[`movie:${i}`] = { ...movie(i), watchedAt: i, watchedSource: "manual" };
    }
    localStorage.setItem(KEY, JSON.stringify({ v: 1, imported: true, settings: {}, titles }));
    load();
    tasteHistory.markWatched(show(1), { at: 99999 });
    expect(tasteHistory.getWatched()).toHaveLength(MAX_TITLES + 1);
  });
});

describe("import from the older stores", () => {
  test("runs once, changes nothing, marks nothing watched", () => {
    const cw = [{ id: 10, mediaType: "movie", title: "Drishyam", posterPath: "/d.jpg", openedAt: 500 }];
    const wl = [{ id: 20, mediaType: "tv", title: "Panchayat", posterPath: "/p.jpg", addedAt: 400 }];
    const we = { 30: { episodes: { S1E1: { watchedAt: 1 } }, lastWatched: { season: 1, episode: 1, at: 600 } }, 31: { episodes: {} } };
    localStorage.setItem("scenic:continue-watching", JSON.stringify(cw));
    localStorage.setItem("scenic:watchlist", JSON.stringify(wl));
    localStorage.setItem("scenic:watched-episodes", JSON.stringify(we));
    load();

    expect(tasteHistory.get("movie", 10)).toMatchObject({ title: "Drishyam", openCount: 1, lastOpenedAt: 500, watchedAt: null });
    expect(tasteHistory.get("tv", 20)).toMatchObject({ title: "Panchayat", openCount: 0, watchedAt: null });
    // Known only by id: flagged so the migration fetches its title later.
    expect(tasteHistory.get("tv", 30)).toMatchObject({ needsMeta: true, openCount: 1, lastOpenedAt: 600, watchedAt: null });
    expect(tasteHistory.get("tv", 31)).toBe(null);
    expect(tasteHistory.getWatched()).toHaveLength(0);

    expect(JSON.parse(localStorage.getItem("scenic:continue-watching"))).toEqual(cw);
    expect(JSON.parse(localStorage.getItem("scenic:watchlist"))).toEqual(wl);
    expect(JSON.parse(localStorage.getItem("scenic:watched-episodes"))).toEqual(we);

    // Not imported a second time.
    tasteHistory.remove("movie", 10);
    load();
    expect(tasteHistory.get("movie", 10)).toBe(null);
  });

  test("clearing Continue Watching leaves taste alone", () => {
    const { continueWatching } = require("./continueWatching");
    continueWatching.track({ id: 10, mediaType: "movie", title: "Drishyam" });
    tasteHistory.recordOpen(movie(10));
    tasteHistory.setRating(movie(10), "loved");
    continueWatching.clear();
    expect(tasteHistory.get("movie", 10)).toMatchObject({ rating: "loved", openCount: 2 });
  });

  test("a corrupt older store does not block the taste store", () => {
    localStorage.setItem("scenic:continue-watching", "{not json");
    localStorage.setItem("scenic:watchlist", JSON.stringify({ nope: true }));
    localStorage.setItem("scenic:watched-episodes", JSON.stringify([1, 2]));
    load();
    expect(() => tasteHistory.getAll()).not.toThrow();
    tasteHistory.markWatched(movie(1));
    expect(tasteHistory.isWatched("movie", 1)).toBe(true);
  });
});

describe("bad storage", () => {
  test.each([
    ["broken JSON", "{oops"],
    ["a string", JSON.stringify("hello")],
    ["an array", JSON.stringify([1, 2, 3])],
    ["null", "null"],
    ["titles of the wrong type", JSON.stringify({ v: 1, imported: true, titles: "x" })],
  ])("recovers from %s", (_, raw) => {
    localStorage.setItem(KEY, raw);
    load();
    expect(tasteHistory.getAll()).toEqual([]);
    tasteHistory.markWatched(movie(1), { at: 5 });
    expect(tasteHistory.isWatched("movie", 1)).toBe(true);
    expect(stored().titles["movie:1"].watchedAt).toBe(5);
  });

  test("drops bad entries and repairs bad fields, keeping the good ones", () => {
    localStorage.setItem(KEY, JSON.stringify({
      v: 1,
      imported: true,
      titles: {
        "movie:1": { id: 1, mediaType: "movie", title: 12, rating: "superb", openCount: "many", watchedAt: "yesterday" },
        "movie:2": { id: 2, mediaType: "movie", title: "Good", watchedAt: 77, watchedSource: "weird", rating: "liked", ratedAt: 80 },
        "book:3": { id: 3, mediaType: "book" },
        junk: null,
        "tv:x": { id: "abc", mediaType: "tv" },
      },
    }));
    load();
    expect(tasteHistory.getAll()).toHaveLength(2);
    expect(tasteHistory.get("movie", 1)).toMatchObject({ title: "", rating: null, openCount: 0, watchedAt: null });
    expect(tasteHistory.get("movie", 2)).toMatchObject({ title: "Good", watchedAt: 77, watchedSource: "auto", rating: "liked" });
  });

  test("blocked storage: works from memory for the visit", () => {
    jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("SecurityError"); });
    jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("SecurityError"); });
    load();
    expect(tasteHistory.getAll()).toEqual([]);
    tasteHistory.markWatched(movie(1));
    tasteHistory.setRating(movie(1), "loved");
    expect(tasteHistory.get("movie", 1)).toMatchObject({ rating: "loved" });
    expect(tasteHistory.isWatched("movie", 1)).toBe(true);
  });

  test("quota error: the change survives in memory and still notifies", () => {
    tasteHistory.markWatched(movie(1), { at: 1 });
    jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("QuotaExceededError"); });
    const seen = jest.fn();
    const off = tasteHistory.subscribe(seen);
    expect(() => tasteHistory.markWatched(movie(2), { at: 2 })).not.toThrow();
    expect(seen).toHaveBeenCalled();
    off();
  });
});

describe("two tabs", () => {
  test("a write from another tab is seen on the next read", () => {
    tasteHistory.markWatched(movie(1), { at: 1 });
    // Another tab marks a second title.
    const other = stored();
    other.titles["movie:2"] = { ...movie(2), watchedAt: 2, watchedSource: "manual" };
    localStorage.setItem(KEY, JSON.stringify(other));
    // This tab then writes: it must build on the other tab's state.
    tasteHistory.setRating(movie(1), "liked");
    expect(tasteHistory.isWatched("movie", 2)).toBe(true);
    expect(tasteHistory.get("movie", 1).rating).toBe("liked");
  });

  test("subscribers hear storage events for this key only", () => {
    const seen = jest.fn();
    const off = tasteHistory.subscribe(seen);
    window.dispatchEvent(new StorageEvent("storage", { key: "scenic:watchlist" }));
    expect(seen).not.toHaveBeenCalled();
    window.dispatchEvent(new StorageEvent("storage", { key: KEY }));
    expect(seen).toHaveBeenCalledTimes(1);
    off();
    window.dispatchEvent(new StorageEvent("storage", { key: KEY }));
    expect(seen).toHaveBeenCalledTimes(1);
  });
});

describe("finish question", () => {
  test("only the most recent question is pending", () => {
    tasteHistory.recordOpen(movie(1));
    tasteHistory.recordOpen(movie(2));
    jest.spyOn(Date, "now").mockReturnValue(1000);
    tasteHistory.setAsk("movie", 1, "finish");
    Date.now.mockReturnValue(2000);
    tasteHistory.setAsk("movie", 2, "finish");
    expect(tasteHistory.getPendingAsk().id).toBe(2);
  });

  test("Not yet holds until the title is opened again", () => {
    tasteHistory.recordOpen(movie(1));
    tasteHistory.setAsk("movie", 1, "declined");
    expect(tasteHistory.getPendingAsk()).toBe(null);
    expect(tasteHistory.get("movie", 1).ask).toBe("declined");
    tasteHistory.recordOpen(movie(1));
    expect(tasteHistory.get("movie", 1).ask).toBeUndefined();
  });

  test("the global switch turns the question off", () => {
    tasteHistory.recordOpen(movie(1));
    tasteHistory.setSetting("askFinish", false);
    tasteHistory.setAsk("movie", 1, "finish");
    expect(tasteHistory.getPendingAsk()).toBe(null);
    tasteHistory.setSetting("askFinish", true);
    tasteHistory.setAsk("movie", 1, "finish");
    expect(tasteHistory.getPendingAsk().id).toBe(1);
  });
});

test("reset forgets everything and does not re-import", () => {
  localStorage.setItem("scenic:continue-watching", JSON.stringify([{ id: 10, mediaType: "movie", title: "X" }]));
  load();
  expect(tasteHistory.getAll()).toHaveLength(1);
  tasteHistory.reset();
  expect(tasteHistory.getAll()).toEqual([]);
  load();
  expect(tasteHistory.getAll()).toEqual([]);
});

test("rating a title does not mark it watched", () => {
  tasteHistory.setRating(show(5), "liked");
  expect(tasteHistory.get("tv", 5)).toMatchObject({ rating: "liked", watchedAt: null });
  expect(tasteHistory.getWatched()).toEqual([]);
});

test("unmarking clears the rating unless told to keep it", () => {
  tasteHistory.markWatched(movie(1), { at: 10 });
  tasteHistory.setRating(movie(1), "loved");
  tasteHistory.unmarkWatched("movie", 1, { keepRating: true });
  expect(tasteHistory.get("movie", 1)).toMatchObject({ watchedAt: null, rating: "loved" });
  tasteHistory.markWatched(movie(1), { at: 20 });
  tasteHistory.unmarkWatched("movie", 1);
  expect(tasteHistory.get("movie", 1)).toBe(null);
});

describe("reset recommendations", () => {
  test("keeps the watch history, clears ratings, hidden titles and opens, and saves resetAt", () => {
    tasteHistory.markWatched(movie(1), { at: 100 });
    tasteHistory.setRating(movie(1), "loved");
    tasteHistory.recordOpen(movie(1));
    tasteHistory.recordOpen(movie(2));
    tasteHistory.setRating(show(3), "disliked");
    tasteHistory.setHidden(movie(4), true);
    expect(tasteHistory.getResetAt()).toBe(0);

    tasteHistory.resetRecommendations(5000);

    expect(tasteHistory.getResetAt()).toBe(5000);
    expect(tasteHistory.getAll()).toHaveLength(1);
    expect(tasteHistory.get("movie", 1)).toMatchObject({ watchedAt: 100, rating: null, openCount: 0, hidden: false });
    expect(tasteHistory.isWatched("movie", 1)).toBe(true);
    // Survives a reload.
    load();
    expect(tasteHistory.getResetAt()).toBe(5000);
    expect(tasteHistory.isWatched("movie", 1)).toBe(true);
  });

  test("does not bring back titles from the older stores", () => {
    localStorage.setItem("scenic:continue-watching", JSON.stringify([{ id: 10, mediaType: "movie", title: "X" }]));
    load();
    tasteHistory.resetRecommendations();
    load();
    expect(tasteHistory.get("movie", 10)).toBe(null);
  });
});

describe("seasons of a series", () => {
  test("a finished season is remembered without marking the series watched", () => {
    tasteHistory.setSeason(show(8), 1, { at: 500, count: 8 });
    expect(tasteHistory.isWatched("tv", 8)).toBe(false);
    expect(tasteHistory.get("tv", 8).seasons).toEqual({ 1: { at: 500, count: 8 } });
    expect(tasteHistory.getPartlyWatched().map((e) => [e.id, e.seasonAt])).toEqual([[8, 500]]);
    expect(tasteHistory.getWatched()).toEqual([]);
  });

  test("seasons add up, unmark one by one, and the entry goes when none is left", () => {
    tasteHistory.setSeason(show(8), 1, { at: 500, count: 8 });
    tasteHistory.setSeason(show(8), 2, { at: 900, count: 6 });
    expect(tasteHistory.getPartlyWatched()[0].seasonAt).toBe(900);
    tasteHistory.setSeason(show(8), 2, null);
    expect(Object.keys(tasteHistory.get("tv", 8).seasons)).toEqual(["1"]);
    tasteHistory.setSeason(show(8), 1, null);
    expect(tasteHistory.get("tv", 8)).toBe(null);
  });

  test("once the whole series is watched it is no longer listed as partly watched", () => {
    tasteHistory.setSeason(show(8), 1, { at: 500, count: 8 });
    tasteHistory.markWatched(show(8), { at: 900, airedCount: 8 });
    expect(tasteHistory.getPartlyWatched()).toEqual([]);
    expect(tasteHistory.getWatched()).toHaveLength(1);
  });

  test("movies have no seasons, and season 0 is ignored", () => {
    tasteHistory.setSeason(movie(1), 1, { at: 5, count: 1 });
    tasteHistory.setSeason(show(8), 0, { at: 5, count: 1 });
    expect(tasteHistory.getAll()).toEqual([]);
  });

  test("survives a reload and a reset of recommendations, and is never evicted", () => {
    tasteHistory.setSeason(show(8), 1, { at: 500, count: 8 });
    tasteHistory.resetRecommendations();
    load();
    expect(tasteHistory.get("tv", 8).seasons).toEqual({ 1: { at: 500, count: 8 } });
  });
});

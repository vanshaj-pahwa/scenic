let tasteHistory, hydrateTaste;
const load = () => {
  jest.resetModules();
  ({ tasteHistory } = require("./tasteHistory"));
  ({ hydrateTaste } = require("./tasteMigration"));
};

const ep = (keys) => Object.fromEntries(keys.map((k) => [k, { watchedAt: 1 }]));
const detailFor = (id) => ({
  id,
  name: `Show ${id}`,
  poster_path: `/s${id}.jpg`,
  seasons: [{ season_number: 0, episode_count: 2 }, { season_number: 1, episode_count: 3 }],
  last_episode_to_air: { season_number: 1, episode_number: 3 },
});

beforeEach(() => {
  localStorage.clear();
  jest.restoreAllMocks();
});

test("fetches titles and posters for series known only by id", async () => {
  localStorage.setItem("scenic:watched-episodes", JSON.stringify({ 5: { episodes: ep(["S1E1"]) } }));
  load();
  const api = { detail: jest.fn(async (t, id) => detailFor(id)) };
  expect(await hydrateTaste({ api })).toEqual({ fetched: 1, failed: 0 });
  expect(api.detail).toHaveBeenCalledWith("tv", 5, { params: {} });
  const e = tasteHistory.get("tv", 5);
  expect(e).toMatchObject({ title: "Show 5", posterPath: "/s5.jpg", watchedAt: null });
  expect(e.needsMeta).toBeUndefined();
  // Nothing left to do: a second run makes no requests.
  await hydrateTaste({ api });
  expect(api.detail).toHaveBeenCalledTimes(1);
});

test("never marks a series watched: partly watched stays in progress, fully marked gets the question", async () => {
  localStorage.setItem("scenic:watched-episodes", JSON.stringify({
    5: { episodes: ep(["S1E1", "S1E2"]) },
    6: { episodes: ep(["S1E1", "S1E2", "S1E3"]) },
  }));
  load();
  await hydrateTaste({ api: { detail: async (t, id) => detailFor(id) } });
  expect(tasteHistory.getWatched()).toEqual([]);
  expect(tasteHistory.get("tv", 5).ask).toBeUndefined();
  expect(tasteHistory.get("tv", 6)).toMatchObject({ ask: "finish", askCtx: { season: 1, episode: 3, airedCount: 3 } });
  expect(tasteHistory.getPendingAsk().id).toBe(6);
});

test("does not touch Continue Watching titles", async () => {
  localStorage.setItem("scenic:continue-watching", JSON.stringify([{ id: 1, mediaType: "movie", title: "Drishyam" }]));
  load();
  const api = { detail: jest.fn() };
  await hydrateTaste({ api });
  expect(api.detail).not.toHaveBeenCalled();
  expect(tasteHistory.isWatched("movie", 1)).toBe(false);
});

test("five at a time, a few per visit, failures retried later and then given up", async () => {
  const series = {};
  for (let i = 1; i <= 13; i++) series[i] = { episodes: ep(["S1E1"]) };
  localStorage.setItem("scenic:watched-episodes", JSON.stringify(series));
  load();
  let active = 0;
  let peak = 0;
  const api = {
    detail: jest.fn(async (t, id) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 1));
      active -= 1;
      if (id === 2) throw new Error("network");
      return detailFor(id);
    }),
  };
  expect(await hydrateTaste({ api })).toEqual({ fetched: 9, failed: 1 });
  expect(peak).toBeLessThanOrEqual(5);
  expect(tasteHistory.get("tv", 2).needsMeta).toBe(true);
  // Next visit: the three that were over the limit, plus the retry.
  expect(await hydrateTaste({ api })).toEqual({ fetched: 3, failed: 1 });
  await hydrateTaste({ api });
  // Three failures: stop asking TMDB for it.
  const calls = api.detail.mock.calls.length;
  await hydrateTaste({ api });
  expect(api.detail.mock.calls.length).toBe(calls);
});

test("two calls at once share one run (StrictMode double effect)", async () => {
  localStorage.setItem("scenic:watched-episodes", JSON.stringify({ 5: { episodes: ep(["S1E1"]) } }));
  load();
  const api = { detail: jest.fn(async (t, id) => detailFor(id)) };
  const [a, b] = await Promise.all([hydrateTaste({ api }), hydrateTaste({ api })]);
  expect(api.detail).toHaveBeenCalledTimes(1);
  expect(a).toBe(b);
});

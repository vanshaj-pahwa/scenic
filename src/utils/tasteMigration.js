// One-time follow-up to the taste import. watchedEpisodes only stores
// series ids, so titles and posters are fetched from TMDB here: a few per
// visit, five at a time, and anything that fails is retried on a later
// visit. Old episode records are open-only, so a series is never marked
// watched from them. If every aired episode is marked, the user is asked.

import { tasteHistory } from "./tasteHistory";
import { watchedEpisodes } from "./watchedEpisodes";
import { queueFinishQuestion } from "./watchedActions";
import { airedInfoFromDetail, allAiredMarked, isSeriesComplete } from "./seriesProgress";
import { mapLimit } from "./mapLimit";

const MAX_FAILS = 3;
let inFlight = null;

// api.detail(mediaType, id, config) is injected (tmdbApi in the app).
export const hydrateTaste = ({ api, limit = 10, concurrency = 5 } = {}) => {
  // One run at a time, which also covers StrictMode's double effect.
  if (inFlight) return inFlight;
  const run = async () => {
    const todo = tasteHistory
      .getAll()
      .filter((e) => e.needsMeta && e.mediaType === "tv" && (e.metaFails || 0) < MAX_FAILS)
      .slice(0, limit);
    if (todo.length === 0) return { fetched: 0, failed: 0 };
    const results = await mapLimit(todo, concurrency, (e) => api.detail("tv", e.id, { params: {} }));
    let fetched = 0;
    let failed = 0;
    results.forEach((r, i) => {
      const e = todo[i];
      const d = r.status === "fulfilled" ? r.value : null;
      if (!d || !(d.name || d.title)) {
        failed += 1;
        tasteHistory.patch("tv", e.id, { metaFails: (e.metaFails || 0) + 1 });
        return;
      }
      fetched += 1;
      tasteHistory.patch("tv", e.id, {
        title: d.name || d.title,
        posterPath: d.poster_path || null,
        needsMeta: null,
        metaFails: null,
      });
      const aired = airedInfoFromDetail(d);
      const episodes = watchedEpisodes.getSeries(String(e.id));
      if (aired && allAiredMarked(episodes, aired) && !isSeriesComplete(episodes, aired)) {
        queueFinishQuestion("tv", e.id, {
          season: aired.lastSeason,
          episode: aired.lastEpisode,
          airedCount: aired.count,
        });
      }
    });
    return { fetched, failed };
  };
  inFlight = run().finally(() => {
    inFlight = null;
  });
  return inFlight;
};

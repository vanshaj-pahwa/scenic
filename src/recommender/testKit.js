// A tiny fake TMDB for the engine tests: no network, fully deterministic.

const DAY = 24 * 60 * 60 * 1000;
export const NOW = Date.UTC(2026, 5, 15, 12);
export { DAY };

// spec: { id, type, title, lang, genres (ids), keywords (names), director,
//         cast (names), year, vote, votes, collection, adult, poster, recs, similar }
const nameId = (name) => {
  let h = 7;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 100000;
  return h + 1;
};

export const listEntry = (s) => {
  const o = {
    id: s.id,
    original_language: s.lang || "en",
    genre_ids: s.genres || [18],
    vote_average: s.vote == null ? 7 : s.vote,
    vote_count: s.votes == null ? 800 : s.votes,
    popularity: s.popularity || 10,
    adult: Boolean(s.adult),
    poster_path: s.poster === null ? null : `/p${s.id}.jpg`,
  };
  const date = s.date === undefined ? `${s.year || 2015}-06-01` : s.date;
  if ((s.type || "movie") === "tv") {
    o.name = s.title || `Show ${s.id}`;
    if (date) o.first_air_date = date;
  } else {
    o.title = s.title || `Movie ${s.id}`;
    if (date) o.release_date = date;
  }
  return o;
};

export const makeApi = (specs, { discover = [] } = {}) => {
  // Discover results are real titles too, so their details can be fetched.
  const byKey = new Map([...discover, ...specs].map((s) => [`${s.type || "movie"}:${s.id}`, s]));
  const find = (type, id) => byKey.get(`${type}:${id}`);
  const calls = { detail: [], discover: [], active: 0, peak: 0 };
  const failing = new Set();
  const track = async (fn) => {
    calls.active += 1;
    calls.peak = Math.max(calls.peak, calls.active);
    await new Promise((r) => setTimeout(r, 0));
    calls.active -= 1;
    return fn();
  };
  const api = {
    detail: (type, id, config) =>
      track(() => {
        calls.detail.push({ type, id, config });
        const s = find(type, id);
        if (!s || failing.has(`${type}:${id}`) || failing.has("*")) throw new Error("network");
        const d = listEntry(s);
        delete d.genre_ids;
        d.genres = (s.genres || [18]).map((g) => ({ id: g }));
        const kws = (s.keywords || []).map((k) => ({ id: nameId(k), name: k }));
        const people = (list) => (list || []).map((n) => ({ id: nameId(n), name: n }));
        if ((s.type || "movie") === "tv") {
          d.keywords = { results: kws };
          d.created_by = people(s.director ? [s.director] : []);
          d.credits = { cast: people(s.cast), crew: [] };
        } else {
          d.keywords = { keywords: kws };
          d.credits = {
            cast: people(s.cast),
            crew: [...people(s.director ? [s.director] : []).map((p) => ({ ...p, job: "Director" })), { id: 999999, name: "Someone", job: "Editor" }],
          };
          if (s.collection) d.belongs_to_collection = { id: s.collection };
        }
        // TMDB tags each recommendation with its own media type.
        const refs = (ids) => ({
          results: (ids || [])
            .map((r) => find(...(String(r).includes(":") ? String(r).split(":") : [s.type || "movie", r])))
            .filter(Boolean)
            .map((x) => ({ ...listEntry(x), media_type: x.type || "movie" })),
        });
        d.recommendations = refs(s.recs);
        d.similar = refs(s.similar);
        return d;
      }),
    discover: (type, params) =>
      track(() => {
        calls.discover.push({ type, params });
        if (failing.has("discover") || failing.has("*")) throw new Error("network");
        return { results: discover.filter((s) => (s.type || "movie") === type).map(listEntry) };
      }),
  };
  return { api, calls, failing };
};

export const liked = (s, at = NOW, rating = "liked") => ({
  id: s.id, mediaType: s.type || "movie", title: s.title || "", posterPath: `/p${s.id}.jpg`,
  rating, ratedAt: at, watchedAt: at, watchedSource: "manual", openCount: 1, lastOpenedAt: at,
});

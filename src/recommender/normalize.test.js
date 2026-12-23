import { normalizeDetail, normalizeListItem, franchiseKey } from "./normalize.js";
import { buildIdf, vectorOf, makeSimilarity } from "./similarity.js";
import { bayesianRating } from "./score.js";
import { DEFAULT_CONFIG } from "./config.js";

const movie = {
  id: 1, title: "Drishyam", poster_path: "/d.jpg", original_language: "hi", release_date: "2015-07-30",
  genres: [{ id: 80 }, { id: 18 }, { id: 53 }], vote_average: 8.1, vote_count: 900, adult: false,
  keywords: { keywords: [{ id: 10, name: "cat and mouse" }, { id: 11, name: "family" }] },
  credits: {
    cast: Array.from({ length: 9 }, (_, i) => ({ id: 100 + i, name: `Actor ${i}` })),
    crew: [{ id: 50, name: "Nishikant Kamat", job: "Director" }, { id: 51, name: "Other", job: "Producer" }],
  },
  belongs_to_collection: { id: 77 },
  recommendations: { results: [{ id: 2, title: "Badla", poster_path: "/b.jpg", genre_ids: [9648], release_date: "2019-03-08" }, null, { title: "no id" }] },
  similar: { results: [{ id: 3, name: "A Show", media_type: "tv", first_air_date: "2020-01-01" }] },
};
const show = {
  id: 1, name: "Reacher", poster_path: "/r.jpg", original_language: "en", first_air_date: "2022-02-03",
  genres: [{ id: 10759 }, { id: 80 }, { id: 10765 }],
  keywords: { results: [{ id: 20, name: "based on novel or book" }] },
  created_by: [{ id: 60, name: "Nick Santora" }],
  credits: { cast: [{ id: 200, name: "Alan Ritchson" }], crew: [{ id: 61, name: "Not the maker", job: "Director" }] },
};

describe("movie and series shapes", () => {
  test("movie: keywords.keywords, director from the crew, top 5 cast, decade", () => {
    const f = normalizeDetail(movie, "movie");
    expect(f).toMatchObject({ key: "movie:1", title: "Drishyam", lang: "hi", decade: 2010, year: 2015, collection: 77, detailed: true });
    expect(f.keywords.map((k) => k.name)).toEqual(["cat and mouse", "family"]);
    expect(f.people).toEqual([{ id: 50, name: "Nishikant Kamat" }]);
    expect(f.cast).toHaveLength(5);
    expect(f.genres).toEqual(["Crime", "Drama", "Thriller"]);
  });

  test("series: keywords.results, created_by, first_air_date", () => {
    const f = normalizeDetail(show, "tv");
    expect(f).toMatchObject({ key: "tv:1", title: "Reacher", decade: 2020 });
    expect(f.keywords.map((k) => k.name)).toEqual(["based on novel or book"]);
    expect(f.people).toEqual([{ id: 60, name: "Nick Santora" }]);
  });

  test("equivalent movie and series genres share names although their ids differ", () => {
    const f = normalizeDetail(show, "tv");
    expect(f.genres).toEqual(["Action", "Adventure", "Crime", "Science Fiction", "Fantasy"]);
    const m = normalizeListItem({ id: 5, title: "X", genre_ids: [28, 878] }, "movie");
    expect(m.genres).toEqual(["Action", "Science Fiction"]);
    // The same numeric id means different things per media type.
    expect(normalizeListItem({ id: 5, name: "X", genre_ids: [10765] }, "movie").genres).toEqual([]);
  });

  test("a movie and a series with the same id get different keys", () => {
    expect(normalizeDetail(movie, "movie").key).not.toBe(normalizeDetail(show, "tv").key);
  });

  test("list entries keep their own media type and drop broken rows", () => {
    const f = normalizeDetail(movie, "movie");
    expect(f.recommendations.map((r) => r.key)).toEqual(["movie:2"]);
    expect(f.similar.map((r) => r.key)).toEqual(["tv:3"]);
  });

  test("missing fields never throw", () => {
    expect(normalizeDetail({ id: 9 }, "movie")).toMatchObject({ key: "movie:9", title: "", keywords: [], people: [], cast: [], recommendations: [], similar: [], decade: null, lang: null });
    expect(normalizeDetail({ id: 9, keywords: null, credits: { cast: "x" }, created_by: "x", recommendations: { results: "x" } }, "tv")).toBeTruthy();
    expect(normalizeDetail(null, "movie")).toBe(null);
    expect(normalizeDetail({}, "movie")).toBe(null);
    expect(normalizeListItem({ id: 1 }, "book")).toBe(null);
  });
});

describe("franchise", () => {
  const key = (title, extra) => franchiseKey({ key: "movie:1", mediaType: "movie", title, collection: null, ...extra });
  test("collection first, then the title without sequel markers", () => {
    expect(key("Anything", { collection: 5 })).toBe("c:5");
    expect(key("Drishyam 2")).toBe(key("Drishyam"));
    expect(key("Dune: Part Two")).toBe(key("Dune"));
    expect(key("Spider-Man: No Way Home")).toBe(key("Spider-Man"));
    expect(key("Spider-Man")).not.toBe(key("Spider"));
    expect(key("Drishyam")).not.toBe(franchiseKey({ key: "tv:1", mediaType: "tv", title: "Drishyam", collection: null }));
  });
});

describe("Bayesian rating", () => {
  const cfg = DEFAULT_CONFIG.scoring;
  test("a 9.5 with 12 votes does not beat an 8.2 with 5000", () => {
    expect(bayesianRating(9.5, 12, cfg)).toBeLessThan(bayesianRating(8.2, 5000, cfg));
    expect(bayesianRating(9.5, 12, cfg)).toBeLessThan(7);
  });
  test("many votes keep their rating, none gives the prior", () => {
    expect(bayesianRating(8.2, 500000, cfg)).toBeCloseTo(8.2, 1);
    expect(bayesianRating(9.9, 0, cfg)).toBe(cfg.bayesPrior);
    expect(bayesianRating(undefined, undefined, cfg)).toBe(cfg.bayesPrior);
  });
});

describe("similarity", () => {
  const mk = (id, over) => normalizeDetail({ ...movie, id, recommendations: null, similar: null, ...over }, "movie");
  const a = mk(1, {});
  const sameKeyword = mk(2, { genres: [{ id: 99 }], original_language: "fr", release_date: "1980-01-01", credits: {}, keywords: { keywords: [{ id: 10, name: "cat and mouse" }] } });
  const sameDrama = mk(3, { genres: [{ id: 18 }], original_language: "fr", release_date: "1980-01-01", credits: {}, keywords: { keywords: [] } });
  const idf = buildIdf([a, sameKeyword, sameDrama, mk(4, { keywords: { keywords: [] } }), mk(5, { keywords: { keywords: [] } })]);
  const sim = makeSimilarity(DEFAULT_CONFIG.features, "full");
  const v = (x) => vectorOf(x, idf);

  test("a rare shared keyword counts for more than sharing Drama", () => {
    expect(sim(v(a), v(sameKeyword)).sim).toBeGreaterThan(sim(v(a), v(sameDrama)).sim);
  });

  test("identical titles score 1 at most and the parts add up to the total", () => {
    const { sim: s, shared } = sim(v(a), v(a));
    expect(s).toBeLessThanOrEqual(1.0001);
    expect(shared.reduce((n, p) => n + p.part, 0)).toBeCloseTo(s, 6);
    expect(shared[0].part).toBeGreaterThanOrEqual(shared[shared.length - 1].part);
  });

  test("a title known only from a list never looks closer than the same title with details", () => {
    const listOnly = normalizeListItem({ ...movie, id: 1 }, "movie");
    expect(sim(v(listOnly), v(a)).sim).toBeLessThan(sim(v(a), v(a)).sim);
  });

  test("sharing Hindi says more than sharing English", () => {
    const hi = sim(v(mk(6, { genres: [], keywords: { keywords: [] }, credits: {} })), v(a)).sim;
    const x = mk(7, { original_language: "en", genres: [], keywords: { keywords: [] }, credits: {} });
    const y = mk(8, { original_language: "en" });
    expect(hi).toBeGreaterThan(sim(v(x), v(y)).sim);
  });

  test("nothing in common, or nothing known, is zero", () => {
    expect(sim(v(a), v(mk(9, { genres: [{ id: 99 }], original_language: "de", release_date: "1950-01-01", credits: {}, keywords: { keywords: [] } }))).sim).toBe(0);
    expect(sim(v(a), null).sim).toBe(0);
    expect(sim({ types: {} }, v(a)).sim).toBe(0);
  });
});

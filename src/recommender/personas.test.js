// The personas from the brief, run against recorded TMDB responses. These
// check properties of real lists; scripts/eval-recommender.mjs measures
// the hit rates.

import { recommend, createMemoryCache } from "./index.js";
import { PERSONAS } from "./__fixtures__/personas.js";
import { fixtureApi, resolvePersona, fixtureNow } from "./__fixtures__/loadFixtures.js";

const NOW = fixtureNow();
const persona = (id) => resolvePersona(PERSONAS.find((p) => p.id === id));
const tasteOf = (p, { dislikes = true } = {}) => [
  ...p.liked.map((x) => ({ ...x, rating: "liked", ratedAt: NOW, watchedAt: NOW })),
  ...(dislikes ? p.disliked : []).map((x) => ({ ...x, rating: "disliked", ratedAt: NOW, watchedAt: NOW })),
];
const run = async (taste) => {
  const { api, stats } = fixtureApi();
  const res = await recommend({ api, taste, now: NOW, cache: createMemoryCache() });
  return { ...res, fixture: stats };
};
const share = (items, test) => items.filter(test).length / items.length;

test("(a) Reacher, Adhura, Panchayat and Drishyam: all four tastes in the top 12", async () => {
  const p = persona("mixed");
  const res = await run(tasteOf(p));
  expect(res.status).toBe("ok");
  const seeds = new Set(res.items.slice(0, 12).filter((it) => !it.explore).map((it) => it.mainSeed.title));
  expect(seeds).toEqual(new Set(p.liked.map((x) => x.title)));
  // None of the four is recommended back.
  const likedKeys = p.liked.map((x) => `${x.mediaType}:${x.id}`);
  expect(res.items.some((it) => likedKeys.includes(it.key))).toBe(false);
  expect(res.stats.requests).toBeLessThanOrEqual(45);
});

test("(b) only Hindi titles: the list stays mostly Hindi", async () => {
  const res = await run(tasteOf(persona("hindi")));
  expect(share(res.items.slice(0, 20), (it) => it.lang === "hi")).toBeGreaterThanOrEqual(0.7);
});

test("(c) only anime: the list stays Japanese animation", async () => {
  const res = await run(tasteOf(persona("anime")));
  const top = res.items.slice(0, 20);
  expect(share(top, (it) => it.lang === "ja")).toBeGreaterThanOrEqual(0.8);
  expect(share(top, (it) => it.genres.includes("Animation"))).toBeGreaterThanOrEqual(0.7);
});

test("(d) one title: honest about it, blended with well-rated titles in the same language", async () => {
  const p = persona("one");
  const res = await run(tasteOf(p));
  expect(res.status).toBe("few");
  const top = res.items.slice(0, 12);
  const blended = top.filter((it) => it.explore);
  expect(blended.length).toBeGreaterThanOrEqual(2);
  expect(blended.length).toBeLessThanOrEqual(5);
  expect(top.every((it) => it.lang === "en")).toBe(true);
  expect(top.filter((it) => !it.explore).every((it) => it.mainSeed.title === p.liked[0].title)).toBe(true);
});

test("(e) loves thrillers and dislikes horror: thrillers stay, horror is rare and no more than without the dislikes", async () => {
  const p = persona("thriller");
  const withDislikes = await run(tasteOf(p));
  const without = await run(tasteOf(p, { dislikes: false }));
  const horror = (res) => res.items.slice(0, 20).filter((it) => it.genres.includes("Horror")).length;
  expect(horror(withDislikes)).toBeLessThanOrEqual(2);
  expect(horror(withDislikes)).toBeLessThanOrEqual(horror(without));
  const thrillerish = (it) => it.genres.some((g) => ["Thriller", "Crime", "Mystery"].includes(g));
  expect(share(withDislikes.items.slice(0, 20), thrillerish)).toBeGreaterThanOrEqual(0.7);
  // The disliked titles themselves never come back.
  const dislikedKeys = p.disliked.map((x) => `${x.mediaType}:${x.id}`);
  expect(withDislikes.items.some((it) => dislikedKeys.includes(it.key))).toBe(false);
});

test("every pick carries a seed, a score and reasons, and nothing repeats", async () => {
  for (const id of ["mixed", "hindi", "anime", "thriller"]) {
    const res = await run(tasteOf(persona(id)));
    const keys = res.items.map((it) => it.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const it of res.items) {
      expect(Number.isFinite(it.score)).toBe(true);
      expect(it.mainSeed.title).toBeTruthy();
      expect(it.posterPath).toBeTruthy();
      expect(it.reasons.length).toBeLessThanOrEqual(2);
      expect(it.reason.length).toBeGreaterThan(0);
    }
  }
});

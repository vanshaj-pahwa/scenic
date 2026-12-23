import React from "react";
import { render, screen, act, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";

// The service talks to TMDB through tmdbApi; point it at a fake catalog.
jest.mock("../api/tmdbApi", () => ({
  __esModule: true,
  default: {
    detail: (...a) => global.__fakeTmdb.detail(...a),
    discover: (...a) => global.__fakeTmdb.discover(...a),
  },
}));

import { makeApi, liked } from "../recommender/testKit.js";
import { tasteHistory } from "./tasteHistory";
import { watchlist } from "./watchlist";
import useRecommendations from "../hooks/useRecommendations";
import {
  ensureRecommendations,
  getRecommendations,
  hideRecommendation,
  seedRecommendations,
  resetRecommendations,
  recommendationStats,
  __resetRecommendationsForTests,
} from "./recommendations";

const G = [[53, 80], [35, 18], [16, 14]];
const seedsSpec = [0, 1, 2].map((i) => ({ id: i + 1, title: `Seed ${i + 1}`, genres: G[i], keywords: [`k${i}`], recs: Array.from({ length: 16 }, (_, j) => 100 + i * 20 + j) }));
const candSpec = [0, 1, 2].flatMap((i) => Array.from({ length: 16 }, (_, j) => ({ id: 100 + i * 20 + j, title: `Pick ${i}-${j}`, genres: G[i], keywords: [`k${i}`], vote: 7 + j / 20 })));
const CATALOG = [...seedsSpec, ...candSpec];

let calls;
const now = Date.now();
const seedTaste = () => seedsSpec.forEach((s) => {
  const e = liked(s, now);
  tasteHistory.markWatched(e, { at: now - 1000, source: "auto" });
  tasteHistory.setRating(e, "liked");
});
const settle = (ms = 30) => act(() => new Promise((r) => setTimeout(r, ms)));
const keys = () => getRecommendations().items.map((it) => it.key);

beforeEach(() => {
  localStorage.clear();
  __resetRecommendationsForTests();
  const kit = makeApi(CATALOG);
  global.__fakeTmdb = kit.api;
  calls = kit.calls;
});

const Home = () => {
  const { items, loading } = useRecommendations();
  return <ul aria-label="home">{loading ? <li>loading</li> : items.slice(0, 20).map((it) => <li key={it.key}>{it.key}</li>)}</ul>;
};
const Watched = () => {
  const { items, loading } = useRecommendations();
  return <ul aria-label="watched">{loading ? <li>loading</li> : items.map((it) => <li key={it.key}>{it.key}</li>)}</ul>;
};
const listOf = (label) => [...screen.getByRole("list", { name: label }).querySelectorAll("li")].map((n) => n.textContent);

test("Home and the Watched tab show the same first 20 in the same order, from one engine run", async () => {
  seedTaste();
  render(<><Home /><Watched /></>);
  await waitFor(() => expect(listOf("home")).not.toContain("loading"));
  const home = listOf("home");
  const watched = listOf("watched");
  expect(home).toHaveLength(20);
  expect(watched.length).toBeGreaterThan(20);
  expect(watched.slice(0, 20)).toEqual(home);
  expect(recommendationStats.runs).toBe(1);
  const details = calls.detail.map((c) => `${c.type}:${c.id}`);
  expect(new Set(details).size).toBe(details.length);
});

test("mounting twice in a row (StrictMode) starts one run", async () => {
  seedTaste();
  ensureRecommendations();
  ensureRecommendations();
  await settle(60);
  expect(recommendationStats.runs).toBe(1);
});

test("a title marked watched leaves both pages at once and the rest does not reshuffle", async () => {
  seedTaste();
  render(<><Home /><Watched /></>);
  await waitFor(() => expect(listOf("home")).not.toContain("loading"));
  const before = listOf("watched");
  const gone = before[2];
  const [mediaType, id] = gone.split(":");
  act(() => {
    tasteHistory.markWatched({ id: Number(id), mediaType, title: "X" }, { source: "manual" });
  });
  // Immediately, before any background work.
  expect(listOf("home")).not.toContain(gone);
  expect(listOf("watched")).toEqual(before.filter((k) => k !== gone));
  // The background refresh finishes: still no reshuffle, at most one new
  // pick added at the front.
  await settle(600);
  const after = listOf("watched");
  const kept = after.filter((k) => before.includes(k));
  expect(kept).toEqual(before.filter((k) => k !== gone));
  expect(after.length - kept.length).toBeLessThanOrEqual(1);
  expect(recommendationStats.runs).toBe(2);
});

test("the refreshed list is shown from the next visit", async () => {
  seedTaste();
  ensureRecommendations();
  await settle(60);
  const first = keys();
  // A fourth taste arrives.
  act(() => {
    tasteHistory.setRating({ id: first[0].split(":")[1] * 1, mediaType: "movie", title: "Y" }, "loved");
  });
  await settle(600);
  expect(keys()).toEqual(first.filter((k) => k !== first[0]));
  ensureRecommendations(); // the next visit
  expect(keys()).not.toContain(first[0]);
  expect(keys()).not.toEqual(first.filter((k) => k !== first[0]));
});

test("Not interested hides that title only, and Undo brings it back in place", async () => {
  seedTaste();
  ensureRecommendations();
  await settle(60);
  const before = keys();
  const item = getRecommendations().items[3];
  act(() => hideRecommendation(item, true));
  expect(keys()).toEqual(before.filter((k) => k !== item.key));
  expect(tasteHistory.get(item.mediaType, item.id)).toMatchObject({ hidden: true, rating: null });
  act(() => hideRecommendation(item, false));
  expect(keys()).toEqual(before);
});

test("saving a title to My List removes it from the picks", async () => {
  seedTaste();
  ensureRecommendations();
  await settle(60);
  const item = getRecommendations().items[0];
  act(() => watchlist.add({ id: item.id, mediaType: item.mediaType, title: item.title }));
  expect(keys()).not.toContain(item.key);
});

test("cold start: no taste means no fake picks; choosing titles shows a list right away", async () => {
  ensureRecommendations();
  await settle(40);
  expect(getRecommendations()).toMatchObject({ status: "cold", items: [], loading: false });
  expect(calls.detail.length).toBe(0);
  act(() => seedsSpec.forEach((s) => tasteHistory.setRating({ id: s.id, mediaType: "movie", title: s.title }, "liked")));
  await settle(700);
  expect(getRecommendations().status).toBe("ok");
  expect(getRecommendations().items.length).toBeGreaterThan(10);
  // Rated but never marked watched.
  expect(tasteHistory.getWatched()).toEqual([]);
});

test("picks from one title are fetched once per title and refreshed when the taste changes", async () => {
  seedTaste();
  const a = seedRecommendations("movie:1");
  expect(seedRecommendations("movie:1")).toBe(a);
  const res = await a;
  expect(res.items.every((it) => it.mainSeed.key === "movie:1")).toBe(true);
  expect(res.stats.requests).toBeLessThanOrEqual(13);
  act(() => tasteHistory.setHidden({ id: res.items[0].id, mediaType: "movie" }, true));
  expect(seedRecommendations("movie:1")).not.toBe(a);
  await settle(600);
});

test("reset recommendations keeps the history and goes back to the starter state", async () => {
  seedTaste();
  ensureRecommendations();
  await settle(60);
  expect(keys().length).toBeGreaterThan(0);
  await act(async () => { await resetRecommendations(); });
  await settle(600);
  expect(tasteHistory.getWatched()).toHaveLength(3);
  expect(getRecommendations().status).toBe("cold");
  // Rating one again brings it back as a signal.
  act(() => tasteHistory.setRating({ id: 1, mediaType: "movie", title: "Seed 1" }, "loved"));
  await settle(700);
  expect(getRecommendations().items.length).toBeGreaterThan(0);
  expect(getRecommendations().items.every((it) => ![1, 2, 3].includes(it.id))).toBe(true);
});

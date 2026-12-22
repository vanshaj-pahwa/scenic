import React from "react";
import { render, screen, fireEvent, act } from "@testing-library/react";
import "@testing-library/jest-dom";
import PosterHost from "./PosterHost";
import { tasteHistory } from "../../utils/tasteHistory";
import { watchlist } from "../../utils/watchlist";
import { continueWatching } from "../../utils/continueWatching";
import { playbackProgress } from "../../utils/playbackProgress";

const item = { id: 603, title: "The Matrix", poster_path: "/m.jpg", vote_average: 8.2, release_date: "1999-03-30" };
const saved = { id: 603, mediaType: "movie", title: "The Matrix", posterPath: "/m.jpg" };

// jsdom has no layout: give the card a width so the prompt opens on it.
const setWidth = (w) => {
  jest.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: w, height: w * 1.5, top: 0, left: 0, right: w, bottom: w * 1.5 });
};

const renderCard = (mediaType = "movie") =>
  render(
    <PosterHost item={item} mediaType={mediaType} className="movie-card-wrap">
      <a href="/movie/603">The Matrix</a>
    </PosterHost>
  );

const watchedButton = () => screen.getByRole("button", { name: /watched/i });

beforeEach(() => {
  localStorage.clear();
  jest.restoreAllMocks();
  jest.useRealTimers();
  setWidth(180);
});

test("the buttons sit beside the card's link, not inside it", () => {
  renderCard();
  const link = screen.getByRole("link");
  const save = screen.getByRole("button", { name: "Add to My List" });
  expect(link.contains(save)).toBe(false);
  expect(link.contains(watchedButton())).toBe(false);
  expect(watchedButton()).toHaveAttribute("aria-pressed", "false");
  expect(watchedButton()).toHaveAccessibleName("Mark The Matrix as watched");
});

test("marking watched: leaves My List and Continue Watching, then asks how it was", () => {
  watchlist.add(saved);
  continueWatching.track(saved);
  renderCard();
  fireEvent.click(watchedButton());
  expect(tasteHistory.get("movie", 603)).toMatchObject({ watchedSource: "manual", title: "The Matrix" });
  expect(watchlist.getAll()).toHaveLength(0);
  expect(continueWatching.getAll()).toHaveLength(0);
  expect(watchedButton()).toHaveAttribute("aria-pressed", "true");
  const dialog = screen.getByRole("dialog");
  expect(dialog).toHaveTextContent("How was it?");
  expect(screen.getByRole("button", { name: "Loved it" })).toHaveFocus();
});

test("a rating is saved and closes the choices; the title stays watched", () => {
  renderCard();
  fireEvent.click(watchedButton());
  fireEvent.click(screen.getByRole("button", { name: "Liked it" }));
  expect(tasteHistory.get("movie", 603).rating).toBe("liked");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(tasteHistory.isWatched("movie", 603)).toBe(true);
  expect(screen.getByText("Rated: Liked it")).toBeInTheDocument();
});

test("Undo restores My List, Continue Watching and the resume position", () => {
  watchlist.add(saved);
  continueWatching.track(saved);
  playbackProgress.save("movie:603", 900, 8000);
  const before = [watchlist.getAll(), continueWatching.getAll(), playbackProgress.get("movie:603")];
  renderCard();
  fireEvent.click(watchedButton());
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect([watchlist.getAll(), continueWatching.getAll(), playbackProgress.get("movie:603")]).toEqual(before);
  expect(tasteHistory.isWatched("movie", 603)).toBe(false);
  expect(watchedButton()).toHaveAttribute("aria-pressed", "false");
});

test("Escape and an outside tap close the choices and it stays watched", () => {
  renderCard();
  fireEvent.click(watchedButton());
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(watchedButton()).toHaveFocus();
  expect(tasteHistory.isWatched("movie", 603)).toBe(true);

  fireEvent.click(watchedButton()); // watched already: reopens the choices
  expect(screen.getByRole("dialog")).toHaveTextContent("Your rating");
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(tasteHistory.isWatched("movie", 603)).toBe(true);
});

test("closes by itself after 8 seconds", () => {
  jest.useFakeTimers();
  renderCard();
  fireEvent.click(watchedButton());
  act(() => { jest.advanceTimersByTime(7900); });
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  act(() => { jest.advanceTimersByTime(200); });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(tasteHistory.isWatched("movie", 603)).toBe(true);
});

test("reopened choices show the current rating and can remove the title", () => {
  tasteHistory.markWatched(saved, { at: Date.now() - 1000 });
  tasteHistory.setRating(saved, "loved");
  renderCard();
  fireEvent.click(watchedButton());
  expect(screen.getByRole("button", { name: "Loved it" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: "Remove from Watched" }));
  expect(tasteHistory.isWatched("movie", 603)).toBe(false);
  // The rating goes with it.
  expect(tasteHistory.get("movie", 603)).toBe(null);
});

test("Tab stays inside the choices while they are open", () => {
  renderCard();
  fireEvent.click(watchedButton());
  const loved = screen.getByRole("button", { name: "Loved it" });
  const undo = screen.getByRole("button", { name: "Undo" });
  expect(loved).toHaveFocus();
  fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
  expect(undo).toHaveFocus();
  fireEvent.keyDown(document, { key: "Tab" });
  expect(loved).toHaveFocus();
  // Focus that escaped (for example by a tap) is pulled back in.
  screen.getByRole("link").focus();
  fireEvent.keyDown(document, { key: "Tab" });
  expect(loved).toHaveFocus();
});

test("a narrow poster uses a bottom sheet instead", () => {
  setWidth(110);
  renderCard();
  fireEvent.click(watchedButton());
  const dialog = screen.getByRole("dialog");
  expect(dialog).toHaveClass("poster-sheet");
  expect(dialog.parentElement).toBe(document.body);
  fireEvent.click(screen.getByRole("button", { name: "Not for me" }));
  expect(tasteHistory.get("movie", 603).rating).toBe("disliked");
});

test("only one card asks at a time", () => {
  render(
    <>
      <PosterHost item={item} mediaType="movie"><a href="/a">A</a></PosterHost>
      <PosterHost item={{ id: 604, title: "Reloaded" }} mediaType="movie"><a href="/b">B</a></PosterHost>
    </>
  );
  fireEvent.click(screen.getByRole("button", { name: "Mark The Matrix as watched" }));
  fireEvent.click(screen.getByRole("button", { name: "Mark Reloaded as watched" }));
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  expect(screen.getByRole("dialog")).toHaveAccessibleName("How was it? Reloaded");
});

test("a movie and a series with the same id are marked separately", () => {
  renderCard("tv");
  fireEvent.click(watchedButton());
  expect(tasteHistory.isWatched("tv", 603)).toBe(true);
  expect(tasteHistory.isWatched("movie", 603)).toBe(false);
  // A whole-series mark invents no episode records.
  expect(localStorage.getItem("scenic:watched-episodes")).toBeNull();
});

test("a change in another tab updates the card", () => {
  renderCard();
  const raw = JSON.parse(localStorage.getItem("scenic:taste") || "null") || { v: 1, imported: true, titles: {} };
  raw.titles["movie:603"] = { ...saved, watchedAt: Date.now(), watchedSource: "manual" };
  localStorage.setItem("scenic:taste", JSON.stringify(raw));
  act(() => { window.dispatchEvent(new StorageEvent("storage", { key: "scenic:taste" })); });
  expect(watchedButton()).toHaveAttribute("aria-pressed", "true");
});

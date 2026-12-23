import React from "react";
import { render, screen, fireEvent, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import { MemoryRouter, Routes, Route, matchRoutes } from "react-router-dom";

// The page talks to TMDB only for background upkeep; keep the network out.
jest.mock("../../api/tmdbApi", () => {
  const offline = () => Promise.reject(new Error("offline"));
  return { __esModule: true, default: { detail: offline, discover: offline, trending: offline } };
});
jest.mock("../../components/glass-select/GlassSelect", () => ({ options, value, onChange, ariaLabel }) => (
  <select aria-label={ariaLabel} value={value} onChange={(e) => onChange(e.target.value)}>
    {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
  </select>
));

import MyList from "./MyList";
import { tasteHistory } from "../../utils/tasteHistory";
import { watchlist } from "../../utils/watchlist";

const DAY = 24 * 60 * 60 * 1000;
const renderAt = (path) =>
  render(
    <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route path="/my-list" element={<MyList />} />
        <Route path="/my-list/watched" element={<MyList />} />
        <Route path="/:category/:id" element={<div>detail page</div>} />
        <Route path="/" element={<div>home page</div>} />
      </Routes>
    </MemoryRouter>
  );
const watch = (id, mediaType, title, daysAgo, rating) => {
  const e = { id, mediaType, title, posterPath: `/p${id}.jpg` };
  tasteHistory.markWatched(e, { at: Date.now() - daysAgo * DAY });
  if (rating) tasteHistory.setRating(e, rating);
};
const titles = () => screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent).filter((t) => !/\d{4}$/.test(t));

beforeEach(() => {
  localStorage.clear();
});

test("/my-list/watched is a static route and beats /:category/:id whatever the order", () => {
  const routes = [
    { path: "/:category/:id", id: "detail" },
    { path: "/my-list", id: "towatch" },
    { path: "/my-list/watched", id: "watched" },
  ];
  expect(matchRoutes(routes, "/my-list/watched")[0].route.id).toBe("watched");
  expect(matchRoutes(routes, "/movie/603")[0].route.id).toBe("detail");
  renderAt("/my-list/watched");
  expect(screen.queryByText("detail page")).toBeNull();
  expect(screen.getByRole("link", { name: /Watched/ })).toHaveAttribute("aria-current", "page");
});

test("both tabs show an empty state instead of sending the user Home", () => {
  renderAt("/my-list");
  expect(screen.getByText("Nothing saved yet")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("link", { name: /Watched/ }));
  expect(screen.getByText("Nothing watched yet")).toBeInTheDocument();
  expect(screen.queryByText("home page")).toBeNull();
});

test("removing the last saved title stays on the page", () => {
  watchlist.add({ id: 1, mediaType: "movie", title: "Drishyam" });
  renderAt("/my-list");
  fireEvent.click(screen.getByRole("button", { name: "Remove from My List" }));
  expect(screen.getByText("Nothing saved yet")).toBeInTheDocument();
  expect(screen.queryByText("home page")).toBeNull();
});

test("sharing is offered for To watch only", () => {
  watchlist.add({ id: 1, mediaType: "movie", title: "Drishyam" });
  watch(2, "movie", "Kahaani", 1);
  renderAt("/my-list");
  expect(screen.getByRole("button", { name: "Share my list" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("link", { name: /Watched/ }));
  expect(screen.queryByRole("button", { name: "Share my list" })).toBeNull();
});

describe("watch history", () => {
  beforeEach(() => {
    watch(1, "movie", "Drishyam", 1, "loved");
    watch(2, "tv", "Panchayat", 3);
    watch(3, "movie", "Andhadhun", 40, "disliked");
    watch(2, "movie", "Badla", 41, "liked"); // same id as the series
  });

  test("newest first, grouped by month, with simple totals", () => {
    renderAt("/my-list/watched");
    expect(titles().filter((t) => ["Drishyam", "Panchayat", "Andhadhun", "Badla"].includes(t))).toEqual(["Drishyam", "Panchayat", "Andhadhun", "Badla"]);
    expect(screen.getByText(/3 movies watched/)).toHaveTextContent("1 series completed");
    const months = screen.getAllByRole("heading", { level: 3 }).filter((h) => /\d{4}$/.test(h.textContent));
    expect(months.length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText(/hours/i)).toBeNull();
  });

  test("filter by movies or series", () => {
    renderAt("/my-list/watched");
    fireEvent.click(screen.getByRole("button", { name: "Series" }));
    expect(screen.getByText("Panchayat")).toBeInTheDocument();
    expect(screen.queryByText("Drishyam")).toBeNull();
    expect(screen.getByRole("button", { name: "Series" })).toHaveAttribute("aria-pressed", "true");
  });

  test("search", () => {
    renderAt("/my-list/watched");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "andha" } });
    expect(screen.getByText("Andhadhun")).toBeInTheDocument();
    expect(screen.queryByText("Drishyam")).toBeNull();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zzz" } });
    expect(screen.getByText("Nothing matches.")).toBeInTheDocument();
  });

  test("sort by title and by my rating", () => {
    renderAt("/my-list/watched");
    const pick = (t) => ["Drishyam", "Panchayat", "Andhadhun", "Badla"].includes(t);
    fireEvent.change(screen.getByLabelText("Sort watched titles"), { target: { value: "title" } });
    expect(titles().filter(pick)).toEqual(["Andhadhun", "Badla", "Drishyam", "Panchayat"]);
    fireEvent.change(screen.getByLabelText("Sort watched titles"), { target: { value: "rating" } });
    expect(titles().filter(pick)).toEqual(["Drishyam", "Badla", "Panchayat", "Andhadhun"]);
  });

  test("remove a title from the history, without touching its namesake", () => {
    renderAt("/my-list/watched");
    fireEvent.click(screen.getByRole("button", { name: /^Watched: Badla/ }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove from Watched" }));
    expect(screen.queryByText("Badla")).toBeNull();
    expect(screen.getByText("Panchayat")).toBeInTheDocument();
    expect(tasteHistory.isWatched("tv", 2)).toBe(true);
  });

  test("a series with new episodes is badged", () => {
    tasteHistory.patch("tv", 2, { newEpisodes: true });
    renderAt("/my-list/watched");
    expect(screen.getByText("New episodes")).toBeInTheDocument();
  });
});

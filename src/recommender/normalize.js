// Turn TMDB responses into one compact shape, hiding the differences
// between movies and series. Every field is optional in practice, so
// nothing here may throw on missing data.

import { genreNames } from "./genres.js";

export const keyOf = (mediaType, id) => `${mediaType}:${id}`;

const str = (v) => (typeof v === "string" && v ? v : null);
const numOr = (v, d = 0) => (Number.isFinite(v) ? v : d);
const yearOf = (date) => {
  const y = parseInt(String(date || "").slice(0, 4), 10);
  return Number.isFinite(y) && y > 1870 ? y : null;
};

// One entry of a TMDB list (recommendations, similar, discover).
export const normalizeListItem = (raw, fallbackType) => {
  if (!raw || typeof raw !== "object" || raw.id == null) return null;
  const mediaType = raw.media_type === "tv" || raw.media_type === "movie" ? raw.media_type : fallbackType;
  if (mediaType !== "movie" && mediaType !== "tv") return null;
  const date = str(raw.release_date) || str(raw.first_air_date);
  const year = yearOf(date);
  return {
    key: keyOf(mediaType, raw.id),
    id: raw.id,
    mediaType,
    title: str(raw.title) || str(raw.name) || "",
    posterPath: str(raw.poster_path),
    backdropPath: str(raw.backdrop_path),
    lang: str(raw.original_language),
    genres: genreNames(mediaType, raw.genre_ids || (raw.genres || []).map((g) => g && g.id)),
    voteAverage: numOr(raw.vote_average),
    voteCount: numOr(raw.vote_count),
    popularity: numOr(raw.popularity),
    date,
    year,
    decade: year ? Math.floor(year / 10) * 10 : null,
    adult: raw.adult === true,
  };
};

const listOf = (block, fallbackType) =>
  ((block && Array.isArray(block.results) && block.results) || [])
    .map((r) => normalizeListItem(r, fallbackType))
    .filter(Boolean);

// A full detail response fetched with
// append_to_response=keywords,credits,recommendations,similar.
export const normalizeDetail = (raw, mediaType) => {
  const base = normalizeListItem(raw, mediaType);
  if (!base) return null;
  // Movies: keywords.keywords. Series: keywords.results.
  const kw = (raw.keywords && (raw.keywords.keywords || raw.keywords.results)) || [];
  const keywords = kw.filter((k) => k && k.id != null).map((k) => ({ id: k.id, name: str(k.name) || "" }));
  // Movies: the director from the crew. Series: created_by.
  const crew = (raw.credits && Array.isArray(raw.credits.crew) && raw.credits.crew) || [];
  const makers = mediaType === "tv"
    ? (Array.isArray(raw.created_by) ? raw.created_by : [])
    : crew.filter((c) => c && c.job === "Director");
  const people = makers.filter((p) => p && p.id != null).slice(0, 3).map((p) => ({ id: p.id, name: str(p.name) || "" }));
  const castRaw = (raw.credits && Array.isArray(raw.credits.cast) && raw.credits.cast) || [];
  const cast = castRaw.filter((c) => c && c.id != null).slice(0, 5).map((c) => ({ id: c.id, name: str(c.name) || "" }));
  const collection = raw.belongs_to_collection && raw.belongs_to_collection.id != null ? raw.belongs_to_collection.id : null;
  return {
    ...base,
    detailed: true,
    keywords,
    people,
    cast,
    collection,
    recommendations: listOf(raw.recommendations, mediaType),
    similar: listOf(raw.similar, mediaType),
  };
};

// Movies in a collection share it. Otherwise fall back to the title with
// sequel markers removed, so "Drishyam 2" and "Drishyam" group together.
export const franchiseKey = (item) => {
  if (item.collection != null) return `c:${item.collection}`;
  const t = String(item.title || "")
    .toLowerCase()
    .replace(/(:|\s[\u2013\u2014-]\s).*$/, "")
    .replace(/\b(part|chapter|season|volume|vol)\b.*$/, "")
    .replace(/\s+(\d+|ii|iii|iv|v)\s*$/, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return t ? `t:${item.mediaType}:${t}` : `k:${item.key}`;
};

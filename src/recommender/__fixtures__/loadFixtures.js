// Jest-only helper: the recorded TMDB responses as an api object for the
// engine, with no network. Unrecorded lookups reject, like a failed call.
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

let store = null;
const load = () => {
  if (!store) {
    const raw = fs.readFileSync(path.join(__dirname, "tmdb.json.gz"));
    store = JSON.parse(zlib.gunzipSync(raw).toString("utf8"));
  }
  return store;
};

const paramKey = (params) => Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join("&");

const fixtureApi = () => {
  const { entries } = load();
  const stats = { calls: 0, missing: 0 };
  const get = (key) => {
    stats.calls += 1;
    if (entries[key]) return Promise.resolve(entries[key]);
    stats.missing += 1;
    return Promise.reject(new Error(`not in fixtures: ${key}`));
  };
  return {
    stats,
    api: {
      detail: (mediaType, id) => get(`detail:${mediaType}:${id}`),
      discover: (mediaType, params) => get(`discover:${mediaType}:${paramKey(params)}`),
    },
  };
};

// Turn a persona's title references into { mediaType, id, title }.
const resolvePersona = (persona) => {
  const { entries } = load();
  const one = (ref) => {
    let id = ref.id;
    const direct = id && entries[`detail:${ref.mediaType}:${id}`];
    const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
    const titleOf = (d) => d && (d.title || d.name);
    if (!direct || !(norm(titleOf(direct)).includes(norm(ref.q)) || norm(ref.q).includes(norm(titleOf(direct))))) {
      id = entries[`search:${ref.mediaType}:${ref.q}:${ref.year || ""}`].id;
    }
    return { mediaType: ref.mediaType, id, title: titleOf(entries[`detail:${ref.mediaType}:${id}`]) };
  };
  return { ...persona, liked: persona.liked.map(one), disliked: (persona.disliked || []).map(one) };
};

module.exports = { fixtureApi, resolvePersona, fixtureNow: () => load().meta.now };

// All TMDB traffic of one engine run goes through here: at most
// `concurrency` requests at once and `maxRequests` in total, counted, and
// never throwing. The api object is injected (tmdbApi in the app), so the
// engine itself imports no HTTP client.

export const APPEND = "keywords,credits,recommendations,similar";

export const createFetcher = ({ api, concurrency = 5, maxRequests = 45, signal = null }) => {
  const stats = { requests: 0, failed: 0, skipped: 0 };
  let active = 0;
  const waiting = [];

  const release = () => {
    active -= 1;
    const next = waiting.shift();
    if (next) next();
  };

  // Resolves to { ok, value } or { ok: false, reason }.
  const run = async (fn) => {
    if (signal && signal.aborted) return { ok: false, reason: "aborted" };
    if (stats.requests >= maxRequests) {
      stats.skipped += 1;
      return { ok: false, reason: "budget" };
    }
    stats.requests += 1;
    if (active >= concurrency) await new Promise((resolve) => waiting.push(resolve));
    active += 1;
    try {
      if (signal && signal.aborted) return { ok: false, reason: "aborted" };
      const value = await fn();
      if (!value || typeof value !== "object") throw new Error("empty response");
      return { ok: true, value };
    } catch (e) {
      stats.failed += 1;
      return { ok: false, reason: "failed" };
    } finally {
      release();
    }
  };

  return {
    stats,
    detail: (mediaType, id) =>
      run(() => api.detail(mediaType, id, { params: { append_to_response: APPEND } })),
    discover: (mediaType, params) => run(() => api.discover(mediaType, params)),
  };
};

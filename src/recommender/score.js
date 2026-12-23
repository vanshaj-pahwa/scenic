// Score one candidate against the user's seeds.
//
// Each candidate is compared with every seed on its own. The score is
// mostly the best single match plus some of the average: merging all seeds
// into one profile would give someone who likes both village comedies and
// thrillers a blurry middle.

import { langName } from "./genres.js";

// Pull ratings with few votes toward the prior.
export const bayesianRating = (voteAverage, voteCount, { bayesVotes, bayesPrior }) => {
  const v = Math.max(0, voteCount || 0);
  const r = Number.isFinite(voteAverage) ? voteAverage : bayesPrior;
  return (v * r + bayesVotes * bayesPrior) / (v + bayesVotes);
};

// -1..1 around the prior.
const qualityOf = (item, cfg) =>
  Math.max(-1, Math.min(1, (bayesianRating(item.voteAverage, item.voteCount, cfg) - cfg.bayesPrior) / 3.5));

const linkValue = (via, links) =>
  via === "rec" ? links.linkRec : via === "similar" ? links.linkSimilar : via === "discover" ? links.linkDiscover : 0;

// ctx: { seeds: [{ key, weight, title }], dislikes, vec(key) -> vector,
//        sim(a, b), maxWeight, links, cfg (scoring config), qualityWeight,
//        langShares: Map(lang -> share of the seed weight in that language) }
// candidate: { item, sources: Map(seedKey -> via) }
export const scoreCandidate = (candidate, ctx) => {
  const { item, sources } = candidate;
  const cfg = ctx.cfg;
  const cv = ctx.vec(item.key);
  let best = null;
  let sum = 0;
  let lists = 0;
  let likeness = 0; // closest any seed comes, on features alone
  for (const seed of ctx.seeds) {
    const strength = Math.sqrt(seed.weight / ctx.maxWeight);
    const { sim, shared, byType } = ctx.sim(cv, ctx.vec(seed.key));
    const via = sources.get(seed.key);
    likeness = Math.max(likeness, sim);
    // A Discover query can be broad (a keyword like "based on novel"
    // matches The Lord of the Rings for a thriller fan), so its hits only
    // count as far as the title also fits the seed's genres.
    const fit = via === "discover" && cfg.discoverGenreFit
      ? Math.min(1, (byType.genre || 0) / cfg.discoverGenreFit)
      : 1;
    const link = linkValue(via, ctx.links) * fit;
    // Appearing next to several seeds is evidence in itself.
    if (via === "discover") lists += (cfg.multiDiscoverShare || 0) * fit;
    else if (via) lists += 1;
    const match = (sim + link) * strength;
    sum += match;
    if (!best || match > best.match) best = { seed, match, strength, shared, link, via };
  }
  if (!best) return null;

  const base = cfg.best * best.match + cfg.average * (sum / ctx.seeds.length);

  // Similarity to a disliked title counts against a candidate only as far
  // as it exceeds its similarity to what the user likes. Someone who loves
  // thrillers and dislikes horror should not lose thrillers for sharing a
  // genre tag with a horror film.
  let penalty = 0;
  for (const d of ctx.dislikes) {
    const { sim } = ctx.sim(cv, ctx.vec(d.key));
    penalty = Math.max(penalty, Math.max(0, sim - likeness) * Math.min(1, Math.abs(d.weight) / 2.5));
  }
  penalty *= cfg.dislike;

  const multi = cfg.multiSeed * Math.min(cfg.multiSeedMax, Math.max(0, lists - 1));
  const q = qualityOf(item, cfg);
  const quality = ctx.qualityWeight * q;
  // How much of what the user watches is in this title's language. Keeps a
  // Hindi or anime taste from drifting into whatever TMDB lists next to it.
  const langShare = (item.lang && ctx.langShares && ctx.langShares.get(item.lang)) || 0;
  const language = (cfg.langAffinity || 0) * langShare;

  // Reasons are the real parts of the score, largest first.
  const parts = best.shared.map((s) => ({
    type: s.type,
    label: s.label,
    value: cfg.best * best.strength * s.part,
  }));
  if (language > 0 && item.lang !== "en") {
    const label = `in ${langName(item.lang)}`;
    const same = parts.find((p) => p.label === label);
    if (same) same.value += language;
    else parts.push({ type: "lang", label, value: language });
  }
  if (best.link > 0) {
    parts.push({
      type: "link",
      label: best.via === "discover" ? "fits what you watch" : "viewers also liked it",
      value: cfg.best * best.strength * best.link,
    });
  }
  if (quality > 0) parts.push({ type: "quality", label: "highly rated", value: quality });
  if (multi > 0) parts.push({ type: "multi", label: "close to several of your titles", value: multi });
  parts.sort((a, b) => b.value - a.value || (a.label < b.label ? -1 : 1));

  return {
    score: base - penalty + multi + quality + language,
    mainSeed: best.seed,
    reasons: parts.filter((p) => p.label).slice(0, 2),
    parts: { base, penalty, multi, quality, language, bestMatch: best.match },
  };
};

// "Like Drishyam: family, cat and mouse"
export const reasonText = (pick) => {
  if (pick.explore) return "Something different: highly rated";
  const labels = (pick.reasons || []).map((r) => r.label).filter(Boolean);
  const from = pick.mainSeed && pick.mainSeed.title;
  if (!from) return labels.join(", ");
  return labels.length ? `Like ${from}: ${labels.join(", ")}` : `Like ${from}`;
};

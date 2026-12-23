// Order the scored candidates for variety. Greedy MMR: each next pick
// trades its score against how similar it is to what is already chosen,
// with hard limits on runs from one seed and titles from one franchise.
// About a tenth of the slots go to exploration.

import { franchiseKey } from "./normalize.js";

// exploreShare and exploreLabel can be overridden per run (with only one
// or two seeds, more slots go to well-rated titles in the same language).
export const rerank = (scored, { vec, sim, config, random, limit, explorePool = [], exploreShare, seeds = [] }) => {
  const R = config.rerank;
  const share = exploreShare == null ? R.exploreShare : exploreShare;
  const left = [...scored].sort((a, b) => b.score - a.score || (a.item.key < b.item.key ? -1 : 1));
  // A tiny seeded jitter breaks ties differently each day, the same way
  // all day.
  for (const c of left) c.jitter = (random() - 0.5) * 0.004;
  const explore = [...explorePool];
  const out = [];
  const franchise = new Map();
  const top = left.length ? Math.max(left[0].score, 1e-6) : 1;

  const runOf = (seedKey) => {
    let n = 0;
    for (let i = out.length - 1; i >= 0 && out[i].mainSeed.key === seedKey && !out[i].explore; i--) n += 1;
    return n;
  };
  const franchiseFull = (c) => (franchise.get(franchiseKey(c.item)) || 0) >= R.maxPerFranchise;
  const take = (c) => {
    out.push(c);
    if (!c.explore) covered.add(c.mainSeed.key);
    const f = franchiseKey(c.item);
    franchise.set(f, (franchise.get(f) || 0) + 1);
  };

  const every = share > 0 ? Math.round(1 / share) : 0;
  // A seed with nothing in the list yet gets a head start, so every taste
  // shows up early instead of the strongest one filling the first rows.
  const covered = new Set();
  const strengthOf = new Map(seeds.map((s) => [s.key, Math.sqrt(s.weight / Math.max(...seeds.map((x) => x.weight)))]));
  while (out.length < limit && (left.length || explore.length)) {
    // Every tenth slot: a well-rated title just outside the usual taste.
    if (every && (out.length + 1) % every === 0 && explore.length) {
      const usable = explore.filter((c) => !franchiseFull(c) && !out.some((o) => o.item.key === c.item.key));
      if (usable.length) {
        const pick = usable[Math.floor(random() * Math.min(5, usable.length))];
        explore.splice(explore.indexOf(pick), 1);
        const at = left.findIndex((c) => c.item.key === pick.item.key);
        if (at !== -1) left.splice(at, 1);
        take({ ...pick, explore: true });
        continue;
      }
    }
    let bestIdx = -1;
    let bestVal = -Infinity;
    for (let i = 0; i < left.length; i++) {
      const c = left[i];
      if (franchiseFull(c)) continue;
      if (runOf(c.mainSeed.key) >= R.maxRunSameSeed) continue;
      let overlap = 0;
      for (const o of out) overlap = Math.max(overlap, sim(vec(c.item.key), vec(o.item.key)).sim);
      const fresh = covered.has(c.mainSeed.key) ? 0 : R.seedCoverage * (strengthOf.get(c.mainSeed.key) || 0);
      const val = R.lambda * (c.score / top) - (1 - R.lambda) * overlap + fresh + c.jitter;
      if (val > bestVal) {
        bestVal = val;
        bestIdx = i;
      }
    }
    if (bestIdx === -1) {
      // Only the run limit can be relaxed (one seed may be all that is
      // left); the franchise limit never is.
      bestIdx = left.findIndex((c) => !franchiseFull(c));
      if (bestIdx === -1) break;
    }
    take(left.splice(bestIdx, 1)[0]);
  }
  return out;
};

import { useEffect, useRef, useState } from "react";
import {
  ensureRecommendations,
  subscribeRecommendations,
  getRecommendations,
  seedRecommendations,
} from "../utils/recommendations";

// The one way pages get recommendations. Home shows the first 20 of
// `items`, the Watched tab shows them all: same list, same order, one
// engine run.
const useRecommendations = () => {
  const [snap, setSnap] = useState(getRecommendations);
  useEffect(() => {
    ensureRecommendations();
    const sync = () => setSnap(getRecommendations());
    sync();
    return subscribeRecommendations(sync);
  }, []);
  return snap;
};

// Picks from one title. While a new title loads the previous picks stay on
// screen, and a late answer for an earlier selection is ignored.
export const useSeedRecommendations = (seedKey, options) => {
  const [state, setState] = useState({ seedKey: null, status: "idle", items: [], loading: false });
  const wanted = useRef(null);
  const budget = options && options.budget;
  const version = options && options.version;
  useEffect(() => {
    wanted.current = seedKey;
    if (!seedKey) {
      setState({ seedKey: null, status: "idle", items: [], loading: false });
      return undefined;
    }
    setState((prev) => ({ ...prev, loading: true }));
    let alive = true;
    seedRecommendations(seedKey, budget == null ? undefined : { budget }).then((res) => {
      if (!alive || wanted.current !== seedKey) return;
      setState({ seedKey, status: res.status, items: res.items, loading: false });
    });
    return () => {
      alive = false;
    };
  }, [seedKey, budget, version]);
  return state;
};

export default useRecommendations;

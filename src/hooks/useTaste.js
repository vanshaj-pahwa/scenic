import { useEffect, useReducer } from "react";
import { tasteHistory } from "../utils/tasteHistory";

// Live taste entry for one title (or null). Re-renders on every taste
// change, including changes made in another tab.
const useTaste = (mediaType, id) => {
  const [, bump] = useReducer((n) => n + 1, 0);
  useEffect(() => tasteHistory.subscribe(bump), []);
  return id == null ? null : tasteHistory.get(mediaType, id);
};

export default useTaste;

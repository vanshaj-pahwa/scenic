// TMDB uses different genre ids for movies and series, and some series
// genres bundle two movie genres. Both map to these shared names.

const MOVIE = {
  28: ["Action"], 12: ["Adventure"], 16: ["Animation"], 35: ["Comedy"], 80: ["Crime"],
  99: ["Documentary"], 18: ["Drama"], 10751: ["Family"], 14: ["Fantasy"], 36: ["History"],
  27: ["Horror"], 10402: ["Music"], 9648: ["Mystery"], 10749: ["Romance"],
  878: ["Science Fiction"], 10770: ["TV Movie"], 53: ["Thriller"], 10752: ["War"], 37: ["Western"],
};

const TV = {
  10759: ["Action", "Adventure"], 16: ["Animation"], 35: ["Comedy"], 80: ["Crime"],
  99: ["Documentary"], 18: ["Drama"], 10751: ["Family"], 10762: ["Kids"], 9648: ["Mystery"],
  10763: ["News"], 10764: ["Reality"], 10765: ["Science Fiction", "Fantasy"], 10766: ["Soap"],
  10767: ["Talk"], 10768: ["War"], 37: ["Western"],
};

export const genreNames = (mediaType, ids) => {
  const table = mediaType === "tv" ? TV : MOVIE;
  const out = [];
  for (const id of ids || []) {
    for (const name of table[id] || []) if (!out.includes(name)) out.push(name);
  }
  return out;
};

// Shared name back to an id usable in a Discover query for that media type.
export const genreId = (mediaType, name) => {
  const table = mediaType === "tv" ? TV : MOVIE;
  for (const id of Object.keys(table)) if (table[id].includes(name)) return Number(id);
  return null;
};

// Rough share of TMDB titles carrying each genre, for IDF. A genre most
// titles have says little; a rare one says more.
const SHARE = {
  Drama: 0.36, Comedy: 0.26, Thriller: 0.14, Action: 0.14, Romance: 0.12, Documentary: 0.11,
  Crime: 0.09, Adventure: 0.09, Horror: 0.09, Animation: 0.08, Family: 0.08,
  "Science Fiction": 0.07, Fantasy: 0.07, Mystery: 0.06, Music: 0.04, History: 0.03,
  "TV Movie": 0.03, War: 0.02, Western: 0.02, Kids: 0.02, Reality: 0.02, News: 0.01,
  Soap: 0.01, Talk: 0.01,
};
export const genreShare = (name) => SHARE[name] || 0.03;

// Same idea for original languages.
const LANG_SHARE = { en: 0.5, ja: 0.06, es: 0.05, fr: 0.05, de: 0.04, ko: 0.03, zh: 0.03, hi: 0.02, it: 0.02, pt: 0.02 };
export const langShare = (code) => LANG_SHARE[code] || 0.01;

const LANG_NAMES = {
  en: "English", hi: "Hindi", ja: "Japanese", ko: "Korean", es: "Spanish", fr: "French",
  de: "German", it: "Italian", pt: "Portuguese", zh: "Chinese", ta: "Tamil", te: "Telugu",
  ml: "Malayalam", kn: "Kannada", bn: "Bengali", mr: "Marathi", pa: "Punjabi", tr: "Turkish",
  ru: "Russian", th: "Thai", sv: "Swedish", da: "Danish", no: "Norwegian", nl: "Dutch",
};
export const langName = (code) => LANG_NAMES[code] || (code ? code.toUpperCase() : "");

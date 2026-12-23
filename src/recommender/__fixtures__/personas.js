// Test personas for the recommender. Used by the Jest persona tests and by
// scripts/eval-recommender.mjs. Titles are looked up once when fixtures are
// recorded (id when known, otherwise a search by q and year).
//
// set: "tune" personas are the ones weights were tuned on; "heldout" ones
// are only used for the final numbers; "show" ones are not scored.

const m = (q, year, id) => ({ mediaType: "movie", q, year, id });
const t = (q, year, id) => ({ mediaType: "tv", q, year, id });

export const PERSONAS = [
  {
    id: "mixed",
    name: "Reacher, Adhura, Panchayat and Drishyam fan",
    set: "show",
    liked: [t("Reacher", 2022, 108978), t("Adhura", 2023), t("Panchayat", 2020), m("Drishyam", 2015, 352173)],
  },
  {
    id: "hindi",
    name: "Only Hindi titles",
    set: "tune",
    liked: [
      m("Drishyam", 2015, 352173), m("Andhadhun", 2018, 534780), m("Kahaani", 2012),
      t("Mirzapur", 2018), t("Paatal Lok", 2020), t("Sacred Games", 2018),
    ],
  },
  {
    id: "anime",
    name: "Only anime",
    set: "tune",
    liked: [
      t("Attack on Titan", 2013, 1429), t("Death Note", 2006, 13916), t("Demon Slayer: Kimetsu no Yaiba", 2019, 85937),
      t("Jujutsu Kaisen", 2020, 95479), t("Fullmetal Alchemist: Brotherhood", 2009, 31911), m("Your Name.", 2016, 372058),
    ],
  },
  {
    id: "one",
    name: "One title",
    set: "show",
    liked: [m("Inception", 2010, 27205)],
  },
  {
    id: "thriller",
    name: "Loves thrillers, dislikes horror",
    set: "tune",
    liked: [m("Se7en", 1995, 807), m("Gone Girl", 2014, 210577), m("Prisoners", 2013, 146233), m("Zodiac", 2007, 1949), m("Shutter Island", 2010, 11324)],
    disliked: [m("The Conjuring", 2013, 138843), m("Insidious", 2011, 49018), m("Hereditary", 2018, 493922)],
  },
  {
    id: "scifi",
    name: "Science fiction films",
    set: "heldout",
    liked: [m("Interstellar", 2014, 157336), m("Arrival", 2016, 329865), m("Blade Runner 2049", 2017, 335984), m("The Martian", 2015, 286217), m("Ex Machina", 2015, 264660)],
  },
  {
    id: "crimetv",
    name: "Crime drama series",
    set: "heldout",
    liked: [t("Breaking Bad", 2008, 1396), t("Better Call Saul", 2015, 60059), t("Ozark", 2017, 69740), t("Narcos", 2015, 63351), t("Fargo", 2014, 60622)],
  },
  {
    id: "korean",
    name: "Korean film and TV",
    set: "heldout",
    liked: [m("Parasite", 2019, 496243), m("Oldboy", 2003, 670), m("Memories of Murder", 2003, 11423), m("Train to Busan", 2016, 396535), t("Squid Game", 2021, 93405)],
  },
];

/**
 * Relic/artifact rating, following the two community optimizers:
 *
 * - HSR: fribbels/hsr-optimizer relic scorer. Every character has substat
 *   weights (0..1, flat ATK/HP/DEF = 0.4 × the % weight). A relic's score is
 *   Σ value × weight × 6.48 / maxRoll, as a percent of the best relic for the
 *   same slot (6 rolls into the top stat + one roll in each next three), and
 *   graded F..WTF+ in 5 % steps. Wrong main stat on body/feet/sphere/rope = "?".
 * - Genshin: frzyc/genshin-optimizer efficiency. Each substat in the filter
 *   counts value ÷ max 5★ roll (100 % = one max roll); the filter is the
 *   character's HoYoLAB-recommended substats. GO has no letter grade.
 */
export type TGame = 'genshin' | 'hsr';

/** [property id, value, roll count]. */
export type TSub = [number, string, number];

/** HSR weights by HoYoLAB property id; parts list allowed main stat ids. */
export interface IHsrWeights {
  stats: Record<number, number>;
  /** Slot (3 body, 4 feet, 5 sphere, 6 rope) → ideal main stats; [] = any. */
  parts: Record<number, number[]>;
}

/** fribbels Stats key → HoYoLAB relic property ids. */
export const HSR_STAT_IDS: Record<string, number[]> = {
  HP: [27],
  ATK: [29],
  DEF: [31],
  HP_P: [32],
  ATK_P: [33],
  DEF_P: [34],
  SPD: [51],
  CR: [52],
  CD: [53],
  ERR: [54],
  OHB: [55],
  EHR: [56],
  RES: [57],
  BE: [58, 59],
  Physical_DMG: [12],
  Fire_DMG: [14],
  Ice_DMG: [16],
  Lightning_DMG: [18],
  Wind_DMG: [20],
  Quantum_DMG: [22],
  Imaginary_DMG: [24],
};

/** Max single roll of a 5★ substat, by HoYoLAB property id. */
const MAX_ROLL: Record<TGame, Record<number, number>> = {
  genshin: {
    2: 298.75,
    3: 5.83,
    5: 19.45,
    6: 5.83,
    8: 23.15,
    9: 7.29,
    20: 3.89,
    22: 7.77,
    23: 6.48,
    28: 23.31,
  },
  hsr: {
    27: 42.33751,
    29: 21.168754,
    31: 21.168754,
    32: 4.32,
    33: 4.32,
    34: 5.4,
    51: 2.6,
    52: 3.24,
    53: 6.48,
    56: 4.32,
    57: 4.32,
    58: 6.48,
  },
};

const HSR_SUBS = Object.keys(MAX_ROLL.hsr).map(Number);
/** Flat sub → its % twin. */
const FLAT_OF: Record<number, number> = { 27: 32, 29: 33, 31: 34 };
/** Main stat id → the substat it blocks (BE main 59 blocks sub 58). */
const MAIN_AS_SUB: Record<number, number> = { 59: 58 };

/** Substat id → character panel stat id and short label for the focus line. */
export const FOCUS: Record<TGame, Record<number, [number, string]>> = {
  genshin: {
    2: [2000, 'HP'],
    3: [2000, 'HP'],
    5: [2001, 'ATK'],
    6: [2001, 'ATK'],
    8: [2002, 'DEF'],
    9: [2002, 'DEF'],
    20: [20, 'CR'],
    22: [22, 'CD'],
    23: [23, 'ER'],
    28: [28, 'EM'],
  },
  hsr: {
    27: [1, 'HP'],
    32: [1, 'HP'],
    29: [2, 'ATK'],
    33: [2, 'ATK'],
    31: [3, 'DEF'],
    34: [3, 'DEF'],
    51: [4, 'SPD'],
    52: [5, 'CR'],
    53: [6, 'CD'],
    54: [9, 'ERR'],
    56: [10, 'EHR'],
    57: [11, 'RES'],
    58: [58, 'BE'],
  },
};

const RATINGS = [
  'F',
  'F+',
  'D',
  'D+',
  'C',
  'C+',
  'B',
  'B+',
  'A',
  'A+',
  'S',
  'S+',
  'SS',
  'SS+',
  'SSS',
  'SSS+',
  'WTF',
  'WTF+',
];

/** fribbels rating for a percent score (5 % per tier; AEON needs verified). */
export const hsrRating = (pct: number) =>
  pct <= 0 ? '?' : RATINGS[Math.min(RATINGS.length - 1, Math.floor(pct / 5))];

/** Weight of an HSR substat, flat stats at 0.4 × their % twin. */
const weightOf = (w: IHsrWeights, id: number) =>
  FLAT_OF[id] != null ? (w.stats[FLAT_OF[id]] ?? 0) * 0.4 : (w.stats[id] ?? 0);

/** Score units of one max roll of `id`. */
const high = (w: IHsrWeights, id: number) => weightOf(w, id) * 6.48;

/** Best possible substat score for a slot given its main stat. */
function hsrIdeal(w: IHsrWeights, mainId: number): number {
  const blocked = MAIN_AS_SUB[mainId] ?? mainId;
  const sorted = HSR_SUBS.map((id) => [id, weightOf(w, id)] as const).sort(
    (a, b) => b[1] - a[1],
  );
  if (!sorted[0][1]) return Infinity;
  const open = sorted.filter(([id, v]) => id !== blocked && v > 0);
  if (!open.length) return Infinity;
  // Only one stat (or one flat/% pair) matters: fribbels' special cases.
  if (sorted[1][1] === 0) return 6 * high(w, open[0][0]);
  if (sorted[2][1] === 0) {
    const [a, b] = [sorted[0][0], sorted[1][0]];
    if (FLAT_OF[a] === b || FLAT_OF[b] === a) {
      const ok = [a, b].filter((id) => id !== blocked);
      return ok.length === 2 ? 6 * high(w, a) + high(w, b) : 6 * high(w, ok[0]);
    }
  }
  const e = HSR_SUBS.filter((id) => id !== blocked)
    .map((id) => high(w, id))
    .sort((a, b) => b - a);
  return 6 * e[0] + e[1] + e[2] + e[3];
}

/** fribbels percent score and rating of one relic. */
export function hsrRelicScore(
  w: IHsrWeights,
  slot: number,
  mainId: number,
  subs: TSub[],
): { pct: number; rating: string } {
  const ideal = hsrIdeal(w, mainId);
  const raw = subs.reduce(
    (s, [id, v]) =>
      s +
      (MAX_ROLL.hsr[id]
        ? (parseFloat(v) * weightOf(w, id) * 6.48) / MAX_ROLL.hsr[id]
        : 0),
    0,
  );
  const pct = ideal === Infinity ? 0 : Math.floor((raw / ideal) * 1000) / 10;
  const allowed = w.parts[slot];
  const wrongMain =
    slot >= 3 &&
    !!allowed?.length &&
    !allowed.includes(mainId) &&
    !(w.stats[mainId] > 0);
  return { pct, rating: wrongMain ? '?' : hsrRating(pct) };
}

/** genshin-optimizer efficiency of one artifact, in % of a max roll. */
export const goEfficiency = (subs: TSub[], filter: number[]) =>
  Math.round(
    subs.reduce(
      (s, [id, v]) =>
        s +
        (filter.includes(id) && MAX_ROLL.genshin[id]
          ? (parseFloat(v) / MAX_ROLL.genshin[id]) * 100
          : 0),
      0,
    ),
  );

/** Genshin crit value of a piece: 2 × CR + CD. */
export const critValue = (subs: TSub[]) =>
  subs.reduce(
    (s, [id, v]) =>
      s + (id === 20 ? 2 * parseFloat(v) : id === 22 ? parseFloat(v) : 0),
    0,
  );

/** HoYoLAB recommendation as fribbels-style weights (all 1). */
export const weightsFromRecommend = (ids: number[]): IHsrWeights => ({
  stats: Object.fromEntries(ids.map((id) => [id, 1])),
  parts: {},
});

/**
 * Parses the `scoring` block of a fribbels character config
 * (src/lib/conditionals/character/**). Returns null if it cannot.
 */
export function parseFribbelsScoring(src: string): IHsrWeights | null {
  const at = src.indexOf('const scoring');
  if (at < 0) return null;
  const end = src.indexOf('presets', at);
  const block = src.slice(at, end > 0 ? end : undefined);
  const statsAt = block.indexOf('stats:');
  const partsAt = block.indexOf('parts:');
  if (statsAt < 0) return null;
  const stats: Record<number, number> = {};
  const statsSrc = block.slice(statsAt, partsAt > 0 ? partsAt : undefined);
  for (const m of statsSrc.matchAll(/\[Stats\.(\w+)\]:\s*([\d.]+)/g))
    for (const id of HSR_STAT_IDS[m[1]] ?? []) stats[id] = Number(m[2]);
  if (!Object.values(stats).some((v) => v > 0)) return null;
  const SLOT: Record<string, number> = {
    Body: 3,
    Feet: 4,
    PlanarSphere: 5,
    LinkRope: 6,
  };
  const parts: Record<number, number[]> = {};
  if (partsAt > 0)
    for (const m of block
      .slice(partsAt)
      .matchAll(/\[Parts\.(\w+)\]:\s*\[([^\]]*)\]/g))
      if (SLOT[m[1]])
        parts[SLOT[m[1]]] = [...m[2].matchAll(/Stats\.(\w+)/g)].flatMap(
          (x) => HSR_STAT_IDS[x[1]] ?? [],
        );
  return { stats, parts };
}

/**
 * Akasha-style build value: RV = rolls in % of a max roll over the useful
 * substats (HoYoLAB recommendation; every substat when `useful` is empty),
 * CV = 2 × CRIT Rate + CRIT DMG.
 */
export function buildValue(
  game: TGame,
  raw: Array<Array<[number, string | number]>>,
  useful: number[] = [],
): { rv: number; cv: number } {
  const [cr, cd] = game === 'genshin' ? [20, 22] : [52, 53];
  let rv = 0;
  let cv = 0;
  for (const subs of raw)
    for (const [id, v] of subs) {
      const n = parseFloat(String(v));
      if (!Number.isFinite(n)) continue;
      if (MAX_ROLL[game][id] && (!useful.length || useful.includes(id)))
        rv += (n / MAX_ROLL[game][id]) * 100;
      if (id === cr) cv += 2 * n;
      if (id === cd) cv += n;
    }
  return { rv: Math.round(rv), cv: Math.round(cv * 10) / 10 };
}

/** fribbels average over a whole HSR build: [slot, main stat id, subs]. */
export function hsrBuildRating(
  w: IHsrWeights,
  pieces: Array<[number, number, TSub[]]>,
): { pct: number; rating: string } | null {
  if (!pieces.length) return null;
  const pcts = pieces.map(
    ([slot, main, subs]) => hsrRelicScore(w, slot, main, subs).pct,
  );
  const pct =
    Math.round((pcts.reduce((x, y) => x + y, 0) / pcts.length) * 10) / 10;
  return { pct, rating: hsrRating(pct) };
}

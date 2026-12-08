import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
  ThumbnailBuilder,
} from 'discord.js';
import { GAME_STYLE } from './hoyolab-card';
import { richEscape } from './hoyolab-telegram.rich';
import {
  critValue,
  FOCUS,
  goEfficiency,
  hsrRating,
  hsrRelicScore,
  IHsrWeights,
  TGame,
  TSub,
  weightsFromRecommend,
} from './hoyolab-relic-score';

/**
 * `/hoyolab characters`: a roster overview and one character's build, as
 * Components V2 (no image rendering dependency). Inputs are the raw
 * HoYoLAB `data` objects (Genshin character/list + detail, HSR avatar/info).
 */

export const ELEMENT_EMOJI: Record<string, string> = {
  pyro: '🔥',
  hydro: '💧',
  anemo: '🌪️',
  electro: '⚡',
  dendro: '🌿',
  cryo: '❄️',
  geo: '🪨',
  fire: '🔥',
  ice: '❄️',
  wind: '🌪️',
  lightning: '⚡',
  physical: '⚔️',
  quantum: '🌀',
  imaginary: '✨',
};
/** Bot application emojis per element (filled by HoyolabEmojiService). */
const CUSTOM_EMOJI: Record<string, { id: string; name: string }> = {};
export function setElementEmojis(
  map: Record<string, { id: string; name: string }>,
) {
  Object.assign(CUSTOM_EMOJI, map);
}
/** Unicode element emoji (Telegram, fallback). */
export const elU = (e?: string) =>
  ELEMENT_EMOJI[String(e).toLowerCase()] ?? '▫️';
/** Discord text emoji: the bot's own icon once synced. */
const el = (e?: string) => {
  const c = CUSTOM_EMOJI[String(e).toLowerCase()];
  return c ? `<:${c.name}:${c.id}>` : elU(e);
};
/** Select-menu option emoji. */
const elOption = (e?: string) => {
  const c = CUSTOM_EMOJI[String(e).toLowerCase()];
  return c ? { id: c.id, name: c.name } : { name: elU(e) };
};
const ELEMENT_NAME: Record<string, string> = {
  pyro: 'Hỏa',
  hydro: 'Thủy',
  anemo: 'Phong',
  electro: 'Lôi',
  dendro: 'Thảo',
  cryo: 'Băng',
  geo: 'Nham',
  fire: 'Hỏa',
  ice: 'Băng',
  wind: 'Phong',
  lightning: 'Lôi',
  physical: 'Vật Lý',
  quantum: 'Lượng Tử',
  imaginary: 'Số Ảo',
};
export const elementName = (e: string) =>
  ELEMENT_NAME[String(e).toLowerCase()] ?? e;
const stars = (n: number) => '★'.repeat(n);
const sep = () =>
  new SeparatorBuilder()
    .setDivider(true)
    .setSpacing(SeparatorSpacingSize.Small);
const text = (s: string) => new TextDisplayBuilder().setContent(s);

export interface IRosterEntry {
  id: string;
  name: string;
  rarity: number;
  level: number;
  /** Constellation (Genshin) / Eidolon (HSR). */
  cons: number;
  element: string;
  weapon?: string;
  /** Refinement / Superimposition. */
  refine?: number;
  /** Build value over all substats (see buildValue). */
  rv?: number;
  cv?: number;
  /** HSR fribbels build rating, e.g. "S" at 56.3%. */
  rating?: string;
  ratingPct?: number;
}

export const genshinRoster = (list: any): IRosterEntry[] =>
  (list?.list ?? []).map((c: any) => ({
    id: String(c.id),
    name: c.name,
    rarity: c.rarity,
    level: c.level,
    cons: c.actived_constellation_num ?? 0,
    element: c.element,
    weapon: c.weapon?.name,
    refine: c.weapon?.affix_level,
  }));

export const hsrRoster = (info: any): IRosterEntry[] =>
  (info?.avatar_list ?? []).map((c: any) => ({
    id: String(c.id),
    name: c.name,
    rarity: c.rarity,
    level: c.level,
    cons: c.rank ?? 0,
    element: c.element,
    weapon: c.equip?.name,
    refine: c.equip?.rank,
  }));

const buildScore = (c: IRosterEntry) =>
  c.ratingPct ?? (c.rv ?? 0) + (c.cv ?? 0);

/** Highest rarity, then level, then build (HSR rating, else RV + CV). */
export const sortRoster = (r: IRosterEntry[]) =>
  [...r].sort(
    (a, b) =>
      b.rarity - a.rarity || b.level - a.level || buildScore(b) - buildScore(a),
  );

export const consLabel = (game: 'genshin' | 'hsr', n: number) =>
  game === 'genshin' ? `C${n}` : `E${n}`;
const refineLabel = (game: 'genshin' | 'hsr', n?: number) =>
  n ? (game === 'genshin' ? `R${n}` : `S${n}`) : '';

/** Component ids of the roster picker (state lives in the cache). */
export const ROSTER_IDS = {
  element: 'hoyoCharEl',
  pick: 'hoyoCharPick',
  prev: 'hoyoCharPrev',
  next: 'hoyoCharNext',
  back: 'hoyoCharBack',
} as const;
/** Characters per roster page (select menus allow 25). */
export const ROSTER_PAGE = 10;
const ALL = 'all';

export interface IRosterFilter {
  /** Element key, or undefined for every element. */
  element?: string;
  page: number;
}

/** Characters shown for a filter, sorted, and the number of pages. */
export function rosterPage(roster: IRosterEntry[], f: IRosterFilter) {
  const list = sortRoster(roster).filter(
    (c) => !f.element || c.element === f.element,
  );
  const pages = Math.max(1, Math.ceil(list.length / ROSTER_PAGE));
  const page = Math.min(Math.max(0, f.page), pages - 1);
  return {
    items: list.slice(page * ROSTER_PAGE, (page + 1) * ROSTER_PAGE),
    page,
    pages,
    total: list.length,
  };
}

/** Roster card: counts, an element filter, then a paged character picker. */
export function rosterView(
  game: 'genshin' | 'hsr',
  owner: { nickname: string; uid: string },
  roster: IRosterEntry[],
  filter: IRosterFilter = { page: 0 },
) {
  const style = GAME_STYLE[game];
  const five = roster.filter((c) => c.rarity === 5).length;
  const byElement = new Map<string, number>();
  for (const c of roster)
    byElement.set(c.element, (byElement.get(c.element) ?? 0) + 1);
  const elements = [...byElement.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([e, n]) => `${el(e)} ${n}`)
    .join('  ');

  const container = new ContainerBuilder()
    .setAccentColor(style.color)
    .addTextDisplayComponents(
      text(
        `### ${style.emoji} Nhân vật · ${owner.nickname}\n-# ${style.name} · UID \`${owner.uid}\``,
      ),
      text(
        `**${roster.length}** nhân vật · **${five}** ★5 · **${roster.length - five}** ★4\n${elements}`,
      ),
    );

  const elementMenu = new StringSelectMenuBuilder()
    .setCustomId(ROSTER_IDS.element)
    .setPlaceholder('Lọc theo nguyên tố…')
    .addOptions(
      {
        label: `Tất cả (${roster.length})`,
        value: ALL,
        default: !filter.element,
      },
      ...[...byElement.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, ROSTER_PAGE - 1)
        .map(([e, n]) => ({
          label: `${elementName(e)} (${n})`,
          value: e,
          emoji: elOption(e),
          default: filter.element === e,
        })),
    );
  const { items, page, pages, total } = rosterPage(roster, filter);
  const menu = new StringSelectMenuBuilder()
    .setCustomId(ROSTER_IDS.pick)
    .setPlaceholder(
      `Xem chi tiết nhân vật…${pages > 1 ? ` (trang ${page + 1}/${pages})` : ''}`,
    )
    .addOptions(
      items.map((c) => ({
        label: `${c.name} · ${consLabel(game, c.cons)} · Lv.${c.level}`.slice(
          0,
          100,
        ),
        value: c.id,
        description: `${stars(c.rarity)} ${c.weapon ?? ''} · ${rvcv(c)}`.slice(
          0,
          100,
        ),
        emoji: elOption(c.element),
      })),
    );
  const start = page * ROSTER_PAGE;
  container
    .addSeparatorComponents(sep())
    .addTextDisplayComponents(
      text(
        [
          ...items.map(
            (c, i) =>
              `\`${String(start + i + 1).padStart(2)}\` ${el(c.element)} **${c.name}** · ${consLabel(game, c.cons)} · Lv.${c.level}\n-# ${c.weapon ?? '—'}${c.refine ? ` ${refineLabel(game, c.refine)}` : ''} · ${game === 'hsr' ? 'Rating' : 'RV · CV'} **${rvcv(c)}**`,
          ),
          `-# Trang ${page + 1}/${pages} · ${total} nhân vật · ${game === 'hsr' ? 'Rating: điểm di vật theo fribbels' : 'RV: tổng lượt roll dòng phụ · CV: 2×CR + CD'}`,
        ].join('\n'),
      ),
    );
  container.addActionRowComponents(
    new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(elementMenu),
    new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu),
  );
  if (pages > 1)
    container.addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(ROSTER_IDS.prev)
          .setLabel('◀')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(page === 0),
        new ButtonBuilder()
          .setCustomId('hoyoCharPageInfo')
          .setLabel(`${page + 1}/${pages} · ${total} nhân vật`)
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(true),
        new ButtonBuilder()
          .setCustomId(ROSTER_IDS.next)
          .setLabel('▶')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(page >= pages - 1),
      ),
    );
  return { components: [container], flags: MessageFlags.IsComponentsV2 };
}

export interface IPiece {
  slot: string;
  main: string;
  /** Main stat with a short name, e.g. "CR 31.1%" (Telegram table). */
  mainShort: string;
  /** [name, value, upgrade rolls, short name, recommended]. */
  subs: Array<[string, string, number, string, boolean]>;
  /** Optimizer score of the piece, e.g. "S+ 56.3%" (HSR) or "450%" (GI). */
  badge?: string;
}

export interface ISet {
  name: string;
  count: number;
  /** [pieces needed, effect] for bonuses that are active. */
  effects: Array<[number, string]>;
}

/** Set id → name and bonus texts (index 0 = 2 pieces, 1 = 4 pieces). */
export type THsrSetInfo = Record<string, { name: string; effects: string[] }>;

const byCount = (a: ISet, b: ISet) => b.count - a.count;

export interface IDetail {
  name: string;
  rarity: number;
  element: string;
  level: number;
  cons: number;
  extra?: string;
  icon?: string;
  splash?: string;
  weapon?: { name: string; level: number; refine: number; rarity: number };
  stats: Array<[string, string]>;
  /** Equipped sets, most pieces first, with their active bonuses. */
  sets: ISet[];
  /** One per artifact/relic piece: slot, main stat, substats. */
  pieces: IPiece[];
  talents: string;
  /** Short panel stats the character builds for, e.g. ["CR", "55.2%"]. */
  focus: Array<[string, string]>;
  /** Overall optimizer score line (Markdown). */
  score?: string;
}

/**
 * Adds optimizer scores (fribbels for HSR, genshin-optimizer for Genshin)
 * and the focus stats line.
 */
function scoreDetail(
  game: TGame,
  d: Omit<IDetail, 'focus'>,
  raw: TSub[][],
  recommend: number[],
  panel: Record<number, string>,
  mains: Array<[number, number]> = [],
  weights: IHsrWeights | null = null,
): IDetail {
  const w =
    game === 'hsr'
      ? (weights ?? (recommend.length ? weightsFromRecommend(recommend) : null))
      : null;
  const order = w
    ? Object.entries(w.stats)
        .filter(([, v]) => v > 0)
        .sort((x, y) => y[1] - x[1])
        .map(([k]) => Number(k))
    : recommend;
  const focus: Array<[string, string]> = [];
  const seen = new Set<number>();
  for (const id of order) {
    const f = FOCUS[game][id];
    if (!f || seen.has(f[0]) || panel[f[0]] == null) continue;
    seen.add(f[0]);
    focus.push([f[1], panel[f[0]]]);
  }
  const out: IDetail = { ...d, focus };
  // Mark recommended substats (weight > 0) so cards can underline them.
  const rec = new Set(order);
  d.pieces.forEach((p, i) =>
    p.subs.forEach((s, j) => (s[4] = rec.has(raw[i]?.[j]?.[0] ?? -1))),
  );
  if (!d.pieces.length) return out;
  if (w) {
    const pcts = d.pieces.map((p, i) => {
      const [slot, main] = mains[i] ?? [0, 0];
      const r = hsrRelicScore(w, slot, main, raw[i] ?? []);
      p.badge = `${r.rating} ${r.pct}%`;
      return r.pct;
    });
    const avg =
      Math.round((pcts.reduce((x, y) => x + y, 0) / pcts.length) * 10) / 10;
    out.score = `Điểm di vật **${hsrRating(avg)}** · TB **${avg}%**${weights ? '' : ' _(theo HoYoLAB)_'}`;
  } else if (game === 'genshin' && recommend.length) {
    const effs = d.pieces.map((p, i) => {
      const e = goEfficiency(raw[i] ?? [], recommend);
      p.badge = `${e}%`;
      return e;
    });
    const cv = Math.round(raw.reduce((x, r) => x + critValue(r), 0) * 10) / 10;
    out.score = `Hiệu suất **${effs.reduce((x, y) => x + y, 0)}%** · CV **${cv}**`;
  }
  return out;
}

/** Short stat names by HoYoLAB property id (main and sub). */
const SHORT: Record<TGame, Record<number, string>> = {
  genshin: {
    2: 'HP',
    3: 'HP',
    5: 'ATK',
    6: 'ATK',
    8: 'DEF',
    9: 'DEF',
    20: 'CR',
    22: 'CD',
    23: 'ER',
    28: 'EM',
    26: 'Heal',
  },
  hsr: {
    27: 'HP',
    29: 'ATK',
    31: 'DEF',
    32: 'HP',
    33: 'ATK',
    34: 'DEF',
    51: 'SPD',
    52: 'CR',
    53: 'CD',
    54: 'ERR',
    55: 'OHB',
    56: 'EHR',
    57: 'RES',
    58: 'BE',
    59: 'BE',
  },
};

function piece(
  game: TGame,
  slot: string,
  main: any,
  subs: any[] | undefined,
  name: (t: number) => string,
): IPiece {
  const short = (t: number) => SHORT[game][t] ?? name(t);
  return {
    slot,
    main: `${name(main.property_type)} ${main.value}`,
    mainShort: `${short(main.property_type)} ${main.value}`,
    subs: (subs ?? []).map(
      (p: any) =>
        [
          name(p.property_type),
          p.value,
          p.times ?? 0,
          short(p.property_type),
          false,
        ] as [string, string, number, string, boolean],
    ),
  };
}

/** Genshin detail from character/detail `list[0]` + its property_map. */
export function genshinDetail(c: any, propertyMap: any): IDetail {
  const rec: number[] =
    c.recommend_relic_property?.recommend_properties?.sub_property_list ?? [];
  const name = (t: number) => propertyMap?.[t]?.name ?? String(t);
  const pick = [2000, 2001, 2002, 28, 20, 22, 23];
  const props = [
    ...(c.selected_properties ?? []),
    ...(c.base_properties ?? []),
  ];
  const stats = pick
    .map((t) => props.find((p: any) => p.property_type === t))
    .filter(Boolean)
    .map((p: any) => [name(p.property_type), p.final] as [string, string]);
  const sets = new Map<string, ISet & { affixes: any[] }>();
  for (const r of c.relics ?? []) {
    const name = r.set?.name;
    if (!name) continue;
    const cur = sets.get(name) ?? {
      name,
      count: 0,
      effects: [],
      affixes: r.set?.affixes ?? [],
    };
    cur.count++;
    sets.set(name, cur);
  }
  for (const v of sets.values())
    v.effects = v.affixes
      .filter((a: any) => a.activation_number <= v.count)
      .map((a: any) => [a.activation_number, a.effect] as [number, string]);
  const skills = (c.skills ?? []).filter((s: any) => s.skill_type === 1);
  const detail: Omit<IDetail, 'focus'> = {
    name: c.base.name,
    rarity: c.base.rarity,
    element: c.base.element,
    level: c.base.level,
    cons: c.base.actived_constellation_num ?? 0,
    extra: `❤️ ${c.base.fetter}`,
    icon: c.base.icon,
    splash: c.base.image,
    weapon: c.weapon && {
      name: c.weapon.name,
      level: c.weapon.level,
      refine: c.weapon.affix_level,
      rarity: c.weapon.rarity,
    },
    stats,
    sets: [...sets.values()]
      .map(({ name, count, effects }) => ({ name, count, effects }))
      .sort(byCount),
    pieces: (c.relics ?? []).map((r: any) =>
      piece('genshin', r.pos_name, r.main_property, r.sub_property_list, name),
    ),
    talents: skills.map((s: any) => s.level).join(' / '),
  };
  return scoreDetail(
    'genshin',
    detail,
    (c.relics ?? []).map((r: any) =>
      (r.sub_property_list ?? []).map((x: any) => [
        x.property_type,
        x.value,
        x.times ?? 0,
      ]),
    ),
    rec,
    Object.fromEntries(props.map((x: any) => [x.property_type, x.final])),
  );
}

const HSR_SLOT: Record<number, string> = {
  1: 'Head',
  2: 'Hands',
  3: 'Body',
  4: 'Feet',
  5: 'Sphere',
  6: 'Rope',
};

/** Rolls beyond the first, as "+2". */
const rolls = (n: number) => (n > 1 ? ` (+${n - 1})` : '');
/** "📘 Thiên phú **1 / 10 / 9**" (Genshin) or "Kỹ năng" (HSR). */
const talentLine = (game: 'genshin' | 'hsr', d: { talents: string }) =>
  d.talents
    ? `📘 ${game === 'genshin' ? 'Thiên phú' : 'Kỹ năng'} **${d.talents}**`
    : '';

/** "Hạng **S** · **22** điểm · 26 dòng hiệu lực · CV 180.2" or ''. */
const scoreLine = (d: IDetail) => d.score ?? '';

const focusLine = (d: IDetail) =>
  d.focus.map(([k, v]) => `${k} **${v}**`).join('・');

const subList = (subs: IPiece['subs']) =>
  subs
    .map(
      ([k, v, t, , r]) =>
        `-# \u2800\u2800• ${r ? `__${k}__` : k}: **${v}**${rolls(t)}`,
    )
    .join('\n');

/** Relic id 61331 → set id "133" (rarity digit, 3-digit set, slot). */
export const relicSetId = (id: unknown) => String(id).slice(1, 4);

/**
 * HSR detail from one avatar_list entry + property_info. HoYoLAB names
 * pieces only; set names come from `setNames` (set id → name), see
 * HsrRelicSets. Unknown sets are left out; pieces keep their own names.
 */
export function hsrDetail(
  c: any,
  propertyInfo: any,
  setInfo: THsrSetInfo = {},
  recommend: number[] = [],
  weights: IHsrWeights | null = null,
): IDetail {
  const name = (t: number) => propertyInfo?.[t]?.name || String(t);
  const pick = [1, 2, 3, 4, 5, 6, 9, 10, 11];
  const stats = pick
    .map((t) => (c.properties ?? []).find((p: any) => p.property_type === t))
    .filter(Boolean)
    .map((p: any) => [name(p.property_type), p.final] as [string, string]);
  const sets = new Map<string, ISet & { texts: string[] }>();
  for (const r of [...(c.relics ?? []), ...(c.ornaments ?? [])]) {
    const info = setInfo[relicSetId(r.id)];
    if (!info) continue;
    const cur = sets.get(info.name) ?? {
      name: info.name,
      count: 0,
      effects: [],
      texts: info.effects,
    };
    cur.count++;
    sets.set(info.name, cur);
  }
  for (const v of sets.values())
    v.effects = v.texts
      .map((t, i) => [i === 0 ? 2 : 4, t] as [number, string])
      .filter(([n, t]) => n <= v.count && !!t);
  const skills = (c.skills ?? []).filter(
    (s: any) => s.point_type === 2 && s.remake !== 'Technique',
  );
  const detail: Omit<IDetail, 'focus'> = {
    name: c.name,
    rarity: c.rarity,
    element: c.element,
    level: c.level,
    cons: c.rank ?? 0,
    icon: c.icon,
    splash: c.image,
    weapon: c.equip && {
      name: c.equip.name,
      level: c.equip.level,
      refine: c.equip.rank,
      rarity: c.equip.rarity,
    },
    stats,
    sets: [...sets.values()]
      .map(({ name, count, effects }) => ({ name, count, effects }))
      .sort(byCount),
    pieces: [...(c.relics ?? []), ...(c.ornaments ?? [])].map((r: any) =>
      piece(
        'hsr',
        r.name ?? HSR_SLOT[r.pos] ?? String(r.pos),
        r.main_property,
        r.properties,
        name,
      ),
    ),
    talents: skills.map((s: any) => s.level).join(' / '),
  };
  return scoreDetail(
    'hsr',
    detail,
    [...(c.relics ?? []), ...(c.ornaments ?? [])].map((r: any) =>
      (r.properties ?? []).map((x: any) => [
        x.property_type,
        x.value,
        x.times ?? 0,
      ]),
    ),
    recommend,
    Object.fromEntries(
      (c.properties ?? []).map((x: any) => [x.property_type, x.final]),
    ),
    [...(c.relics ?? []), ...(c.ornaments ?? [])].map(
      (r: any) => [r.pos, r.main_property?.property_type] as [number, number],
    ),
    weights,
  );
}

/** One character's build card. */
export function characterView(
  game: 'genshin' | 'hsr',
  d: IDetail,
  backId?: string,
) {
  const style = GAME_STYLE[game];
  const container = new ContainerBuilder().setAccentColor(style.color);
  if (d.splash)
    container.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder().setURL(d.splash),
      ),
    );
  const head = text(
    `## ${d.name}\n${el(d.element)} ${stars(d.rarity)} · Lv. **${d.level}** · **${consLabel(game, d.cons)}**${d.extra ? ` · ${d.extra}` : ''}\n${talentLine(game, d)}`,
  );
  if (d.icon)
    container.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(head)
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(d.icon)),
    );
  else container.addTextDisplayComponents(head);

  if (d.weapon)
    container.addTextDisplayComponents(
      text(
        `${game === 'genshin' ? '🗡️' : '💿'} **${d.weapon.name}** ${refineLabel(game, d.weapon.refine)} · Lv.${d.weapon.level} · ${stars(d.weapon.rarity)}`,
      ),
    );
  container.addSeparatorComponents(sep());

  container.addTextDisplayComponents(
    text(
      `**Chỉ số**\n${d.stats.map(([k, v]) => `- ${k}: **${v}**`).join('\n')}`,
    ),
  );
  container.addSeparatorComponents(sep());

  // Sets as a bullet list; pieces in their own block so the list ends.
  const setList = d.sets
    .map(
      (x) =>
        `- **${x.name}** ×${x.count}` +
        x.effects
          .map(([n, t]) => `\n-# \u2800\u2800• _${n} món:_ ${t}`)
          .join(''),
    )
    .join('\n');
  container.addTextDisplayComponents(
    text(
      `**${game === 'genshin' ? 'Thánh di vật' : 'Di vật'}**${d.score ? ` · ${scoreLine(d)}` : ''}${setList ? `\n${setList}` : ''}`,
    ),
    text(
      d.pieces
        .map(
          (p) =>
            `**${p.slot}** · ${p.main}${p.badge ? ` · \`${p.badge}\`` : ''}\n${subList(p.subs)}`,
        )
        .join('\n'),
    ),
  );
  container.addTextDisplayComponents(text(`-# ${style.emoji} ${style.name}`));
  if (backId)
    container.addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(backId)
          .setLabel('◀ Danh sách')
          .setStyle(ButtonStyle.Secondary),
      ),
    );
  return { components: [container], flags: MessageFlags.IsComponentsV2 };
}

/** Telegram rich Markdown for one character's build. */
export function characterRich(game: 'genshin' | 'hsr', d: IDetail): string {
  const esc = richEscape;
  const blocks: string[] = [];
  if (d.splash) blocks.push(`![](${d.splash})`);
  blocks.push(
    `# ${esc(d.name)}`,
    `${elU(d.element)} ${stars(d.rarity)} · Lv. **${d.level}** · **${consLabel(game, d.cons)}**${d.extra ? ` · ${d.extra}` : ''}  \n${talentLine(game, d)}` +
      (d.weapon
        ? `  \n${game === 'genshin' ? '🗡️' : '💿'} **${esc(d.weapon.name)}** ${refineLabel(game, d.weapon.refine)} · Lv.${d.weapon.level} · ${stars(d.weapon.rarity)}`
        : ''),
    d.focus.length ? `> ${focusLine(d)}` : '',
    // A table must stay one block: rows joined by single newlines.
    [
      '<details><summary>Chỉ số</summary>',
      '',
      '| Chỉ số | Giá trị |',
      '|:--|--:|',
      ...d.stats.map(([k, v]) => `| ${esc(k)} | **${v}** |`),
      '</details>',
    ].join('\n'),
    `## ${game === 'genshin' ? 'Thánh di vật' : 'Di vật'}`,
    scoreLine(d),
    // Each set folds its bonuses (small text) behind its name.
    d.sets
      .map((x) =>
        x.effects.length
          ? [
              `<details><summary>${esc(x.name)} ×${x.count}</summary>`,
              '',
              ...x.effects.map(
                ([n, t]) => `- <sub>_${n} món:_ ${esc(t)}</sub>`,
              ),
              '</details>',
            ].join('\n')
          : `- **${esc(x.name)}** ×${x.count}`,
      )
      .join('\n\n'),
  );
  if (d.pieces.length)
    blocks.push(
      [
        '<details><summary>Chỉ số phụ</summary>',
        '',
        '| Món | Chính | Phụ | Điểm |',
        '|:--|:--|:--|:--|',
        ...d.pieces.map(
          (p) =>
            `| ${esc(p.slot)} | **${esc(p.mainShort)}** | ${p.subs
              .map(
                ([, v, t, k, r]) =>
                  `${r ? `<u>${esc(k)}</u>` : esc(k)}: **${v}**${t > 1 ? `<sup>+${t - 1}</sup>` : ''}`,
              )
              .join('<br>')} | ${p.badge ? `**${p.badge}**` : ''} |`,
        ),
        '</details>',
      ].join('\n'),
    );
  return blocks.filter(Boolean).join('\n\n');
}

/** Build column: HSR rating "S 56.3%", else RV · CV "2980% · 260.4". */
export const rvcv = (c: IRosterEntry) =>
  c.rating
    ? `${c.rating} ${c.ratingPct}%`
    : c.rv == null
      ? '—'
      : `${c.rv}% · ${c.cv}`;

import type { THoyoGame } from './types/hoyolab';
import {
  extractStamina,
  STAMINA_LABEL,
  type TNoteGame,
} from './hoyolab-reminder.logic';
import {
  GAME_STYLE,
  groupByGame,
  IHoyoCard,
  IHoyoCardAccount,
  progressBar,
} from './hoyolab-card';

/**
 * Weekly content, endgame seasons and monthly income. Builders take the raw
 * HoYoLAB `data` objects and return card lines (Discord markdown subset).
 */

const num = (v: unknown): number | null => {
  const x = typeof v === 'string' ? Number(v) : v;
  return typeof x === 'number' && Number.isFinite(x) ? x : null;
};
const fmt = (v: number) => v.toLocaleString('en-US');
const compact = (v: number) =>
  v >= 1e6
    ? `${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1)}M`
    : v >= 1e4
      ? `${Math.round(v / 1e3)}K`
      : fmt(v);
/** "▲ 12%" / "▼ 15%" / "= 0%" vs last month. */
const trend = (rate: number | null) =>
  rate === null
    ? ''
    : rate > 0
      ? `▲ ${rate}%`
      : rate < 0
        ? `▼ ${-rate}%`
        : '= 0%';

type TEntry = IHoyoCardAccount & { game: THoyoGame };

// ─── Weekly content ──────────────────────────────────────────

/** One cell per run for small counts (≤ 10), else nothing. */
const tick = (done: number, max: number) =>
  max <= 10 ? `${progressBar(done, max)} ` : '';

/** Unfinished weekly items for one account: [emoji, label, progress]. */
export function weeklyItems(
  game: THoyoGame,
  note: any,
): Array<[string, string, string]> {
  if (!note) return [];
  const items: Array<[string, string, string]> = [];
  switch (game) {
    case 'genshin': {
      const left = num(note.remain_resin_discount_num);
      const limit = num(note.resin_discount_num_limit);
      if (left && limit)
        items.push([
          '🐉',
          'Boss tuần giảm resin',
          `${tick(limit - left, limit)}còn **${left}/${limit}** lượt`,
        ]);
      const tf = note.transformer;
      if (tf?.obtained && tf.recovery_time?.reached)
        items.push([
          '⚙️',
          'Máy biến đổi tham số',
          '**đã hồi**, dùng được ngay',
        ]);
      break;
    }
    case 'hsr': {
      const cur = num(note.current_rogue_score);
      const max = num(note.max_rogue_score);
      if (cur !== null && max && cur < max)
        items.push(['🌌', 'Điểm Universe tuần', `**${fmt(cur)}/${fmt(max)}**`]);
      const left = num(note.weekly_cocoon_cnt);
      const limit = num(note.weekly_cocoon_limit);
      if (left && limit)
        items.push([
          '⚔️',
          'Echo of War',
          `${tick(limit - left, limit)}còn **${left}/${limit}** lượt`,
        ]);
      break;
    }
    case 'zzz': {
      const cur = num(note.weekly_task?.cur_point);
      const max = num(note.weekly_task?.max_point);
      if (cur !== null && max && cur < max)
        items.push(['📅', 'Ridu Weekly', `**${fmt(cur)}/${fmt(max)}**`]);
      const done = num(note.bounty_commission?.num);
      const total = num(note.bounty_commission?.total);
      if (done !== null && total && done < total)
        items.push([
          '🎯',
          'Bounty Commission',
          `${tick(done, total)}**${done}/${total}**`,
        ]);
      break;
    }
  }
  return items;
}

/** Unfinished weekly content for one account, or [] when all done. */
export function weeklyStatus(game: THoyoGame, note: any): string[] {
  return weeklyItems(game, note).map(([e, l, p]) => `${e} ${l} · ${p}`);
}

/** Weekly items as a Telegram rich table, or undefined when none. */
export function weeklyRich(game: THoyoGame, note: any): string | undefined {
  const items = weeklyItems(game, note);
  if (!items.length) return undefined;
  return [
    '| Việc | Tiến độ |',
    '|:--|:--|',
    ...items.map(([e, l, p]) => `| ${e} ${cell(l)} | ${cell(p)} |`),
  ].join('\n');
}

export function weeklyCard(entries: TEntry[]): IHoyoCard | null {
  const withLines = entries.filter((e) => e.lines.length);
  if (!withLines.length) return null;
  return {
    title: '🗓️ Việc tuần chưa xong',
    games: groupByGame(withLines),
    footer: 'Reset thứ Hai 04:00 (giờ server)',
  };
}

// ─── Endgame seasons ─────────────────────────────────────────

export interface IEndgameMode {
  /** Short display name. */
  name: string;
  emoji: string;
  /** Unix seconds. */
  end: number;
  /** Stars or medals earned / max; null when the mode has no star count. */
  cur: number | null;
  max: number | null;
  /** Extra detail, e.g. "Tầng 12-3" or "Act 8". */
  detail?: string;
  /** Nothing played this season. */
  untouched: boolean;
}

const hsrTime = (t: any): number => {
  if (!t?.year) return 0;
  // HSR reports server-local (UTC+8) wall clock.
  return Math.floor(
    Date.UTC(t.year, t.month - 1, t.day, t.hour - 8, t.minute ?? 0) / 1000,
  );
};

/** Genshin modes from spiralAbyss / role_combat / hard_challenge data. */
export function genshinEndgame(abyss: any, theater: any, stygian: any) {
  const modes: IEndgameMode[] = [];
  if (abyss?.is_unlock) {
    const star = num(abyss.total_star) ?? 0;
    modes.push({
      name: 'Spiral Abyss',
      emoji: '🌀',
      end: num(abyss.end_time) ?? 0,
      cur: star,
      max: 36,
      detail:
        abyss.max_floor && abyss.max_floor !== '0-0'
          ? `Tầng ${abyss.max_floor}`
          : undefined,
      untouched: !num(abyss.total_battle_times) && !star,
    });
  }
  const th = theater?.data?.find((d: any) => d.schedule?.schedule_type === 1);
  if (theater?.is_unlock && th) {
    const stat = th.stat ?? {};
    const medals = num(stat.medal_num) ?? 0;
    modes.push({
      name: 'Imaginarium Theater',
      emoji: '🎭',
      end: num(th.schedule?.end_time) ?? 0,
      cur: th.has_data ? medals : 0,
      max: null,
      detail: th.has_data
        ? `Act **${stat.max_round_id}** · ${medals} 🏅`
        : undefined,
      untouched: !th.has_data,
    });
  }
  const st = stygian?.data?.[0];
  if (stygian?.is_unlock && st?.schedule?.is_valid) {
    const best = st.single?.best;
    modes.push({
      name: 'Stygian Onslaught',
      emoji: '⚔️',
      end: num(st.schedule.end_time) ?? 0,
      cur: null,
      max: null,
      detail: best
        ? `Độ khó **${best.difficulty}** · ${best.second}s`
        : undefined,
      untouched: !st.single?.has_data,
    });
  }
  return modes;
}

/** HSR modes from challenge / challenge_story / challenge_boss data. */
export function hsrEndgame(moc: any, pf: any, as: any) {
  const mode = (
    d: any,
    name: string,
    emoji: string,
    max: number,
  ): IEndgameMode | null => {
    const g =
      d?.groups?.find((x: any) => x.status === 'Running') ?? d?.groups?.[0];
    if (!g) return null;
    const star = num(d.star_num) ?? 0;
    return {
      name,
      emoji,
      end: hsrTime(g.end_time),
      cur: star,
      max,
      detail: d.has_data && d.max_floor ? d.max_floor : undefined,
      untouched: !d.has_data,
    };
  };
  return [
    mode(moc, 'Memory of Chaos', '🌀', 36),
    mode(pf, 'Pure Fiction', '📖', 12),
    mode(as, 'Apocalyptic Shadow', '👁️', 12),
  ].filter((m): m is IEndgameMode => !!m);
}

/** One line per mode; maxed modes get ✅, untouched ones ⚠️. */
export function endgameLines(modes: IEndgameMode[]): string[] {
  return modes.map((m) => {
    const maxed = m.max !== null && m.cur !== null && m.cur >= m.max;
    const mark = m.untouched ? '⚠️' : maxed ? '✅' : '';
    const score =
      m.max !== null && m.cur !== null
        ? `${progressBar(m.cur, m.max)} **${m.cur}/${m.max}★**`
        : '';
    const head = `${m.emoji} **${m.name}** ${mark}`.trim();
    const body = m.untouched
      ? 'Chưa đánh mùa này'
      : [score, m.detail].filter(Boolean).join(' · ');
    return `${head}\n${body}\n-# Kết thúc <t:${m.end}:R>`;
  });
}

/** Modes ending within `withinSec` that are untouched or not maxed. */
export function endgameDue(
  modes: IEndgameMode[],
  nowSec: number,
  withinSec = 3 * 86400,
): IEndgameMode[] {
  return modes.filter(
    (m) =>
      m.end > nowSec &&
      m.end - nowSec <= withinSec &&
      (m.untouched || (m.max !== null && (m.cur ?? 0) < m.max)),
  );
}

export function endgameCard(
  entries: TEntry[],
  reminder: boolean,
): IHoyoCard | null {
  const withLines = entries.filter((e) => e.lines.length);
  if (!withLines.length) return null;
  return {
    title: reminder ? '⏳ Endgame sắp hết mùa' : '🏆 Endgame mùa này',
    games: groupByGame(withLines),
    footer: reminder
      ? 'Nhắc khi còn 3 ngày, 2 ngày, 1 ngày và 6 giờ, chỉ chế độ chưa max'
      : undefined,
  };
}

// ─── Monthly income (Traveler's Diary / Trailblaze Calendar) ─

/** Genshin diary sources by action_id (names come localized). */
const GENSHIN_SOURCE_EMOJI: Record<number, string> = {
  0: '📦',
  1: '🧭',
  2: '📜',
  3: '📅',
  4: '🌀',
  5: '✉️',
  6: '🎉',
  7: '🎭',
};

const SOURCE_EMOJI: Record<string, string> = {
  other: '📦',
  'daily activity': '📅',
  daily_reward: '📅',
  events: '🎉',
  event: '🎉',
  event_reward: '🎉',
  mail: '✉️',
  mail_reward: '✉️',
  quests: '📜',
  adventure: '🧭',
  adventure_reward: '🧭',
  'adventure rewards': '🧭',
  'spiral abyss': '🌀',
  abyss_reward: '🌀',
  'forgotten hall': '🌀',
  'imaginarium theater': '🎭',
  space_reward: '🌌',
  'accumulated point rewards': '🌌',
};

/** Diary month for one account: totals, trend and top sources. */
export function diaryLines(game: THoyoGame, diary: any): string[] {
  const m = diary?.month_data;
  if (!m) return [];
  const lines: string[] = [];
  const groups: any[] = (m.group_by ?? []).filter((g: any) => num(g.num));
  if (game === 'genshin') {
    const p = num(m.current_primogems) ?? 0;
    lines.push(
      `💎 **${fmt(p)}** Nguyên thạch · ≈ **${Math.floor(p / 160)}** lượt cầu nguyện`,
      `-# Tháng trước ${fmt(num(m.last_primogems) ?? 0)} · ${trend(num(m.primogem_rate))}`,
      `🪙 **${compact(num(m.current_mora) ?? 0)}** Mora · ${trend(num(m.mora_rate))}`,
    );
  } else if (game === 'hsr') {
    const j = num(m.current_hcoin) ?? 0;
    lines.push(
      `💎 **${fmt(j)}** Stellar Jade · ≈ **${Math.floor(j / 160)}** lượt warp`,
      `-# Tháng trước ${fmt(num(m.last_hcoin) ?? 0)} · ${trend(num(m.hcoin_rate))}`,
      `🎫 **${fmt(num(m.current_rails_pass) ?? 0)}** Pass · ${trend(num(m.rails_rate))}`,
    );
  } else if (game === 'zzz') {
    const list: any[] = m.list ?? [];
    const poly =
      num(list.find((x) => x.data_type === 'PolychromesData')?.count) ?? 0;
    lines.push(
      `💎 **${fmt(poly)}** Polychrome · ≈ **${Math.floor(poly / 160)}** lượt`,
    );
  }
  if (groups.length) {
    lines.push('**Nguồn thu**');
    for (const g of groups.slice(0, 5)) {
      const label: string = g.action_name ?? g.action ?? '?';
      const emoji =
        GENSHIN_SOURCE_EMOJI[num(g.action_id) ?? -1] ??
        SOURCE_EMOJI[String(g.action).toLowerCase()] ??
        SOURCE_EMOJI[label.toLowerCase()] ??
        '📦';
      lines.push(
        `${emoji} ${label} · **${fmt(num(g.num) ?? 0)}** · ${g.percent}%`,
      );
    }
  }
  return lines;
}

export function diaryCard(
  entries: TEntry[],
  monthLabel: string,
): IHoyoCard | null {
  const withLines = entries.filter((e) => e.lines.length);
  if (!withLines.length) return null;
  return {
    title: `📊 Thu nhập tháng ${monthLabel}`,
    games: groupByGame(withLines),
  };
}

// ─── Telegram rich variants (tables) ─────────────────────────

/** "còn 2 ngày 5 giờ" / "còn 3 giờ" / "đã kết thúc". */
export const timeLeft = (end: number, nowSec: number) => {
  const left = end - nowSec;
  if (left <= 0) return 'đã kết thúc';
  const d = Math.floor(left / 86400);
  const h = Math.floor((left % 86400) / 3600);
  return d
    ? `còn ${d} ngày${h ? ` ${h} giờ` : ''}`
    : `còn ${Math.max(h, 1)} giờ`;
};

const cell = (s: string) => s.replace(/\|/g, '\\|');

/** Endgame modes as a rich Markdown table. */
export function endgameRich(
  modes: IEndgameMode[],
  nowSec = Math.floor(Date.now() / 1000),
): string {
  const rows = modes.map((m) => {
    const maxed = m.max !== null && m.cur !== null && m.cur >= m.max;
    const score =
      m.max !== null && m.cur !== null ? `**${m.cur}/${m.max}★**` : '';
    const progress = m.untouched
      ? '⚠️ Chưa đánh'
      : [maxed ? `✅ ${score}` : score, m.detail].filter(Boolean).join(' · ');
    return `| ${m.emoji} ${cell(m.name)} | ${cell(progress)} | ${timeLeft(m.end, nowSec)} |`;
  });
  return ['| Chế độ | Tiến độ | Kết thúc |', '|:--|:--|:--|', ...rows].join(
    '\n',
  );
}

/** Diary month: totals in a quote, sources in a collapsible table. */
export function diaryRich(game: THoyoGame, diary: any): string | undefined {
  const m = diary?.month_data;
  if (!m) return undefined;
  const quote: string[] = [];
  if (game === 'genshin') {
    const p = num(m.current_primogems) ?? 0;
    quote.push(
      `💎 **${fmt(p)}** Nguyên thạch · ≈ **${Math.floor(p / 160)}** lượt`,
      `🪙 **${compact(num(m.current_mora) ?? 0)}** Mora · ${trend(num(m.mora_rate))}`,
      `_Tháng trước ${fmt(num(m.last_primogems) ?? 0)} nguyên thạch · ${trend(num(m.primogem_rate))}_`,
    );
  } else if (game === 'hsr') {
    const j = num(m.current_hcoin) ?? 0;
    quote.push(
      `💎 **${fmt(j)}** Stellar Jade · ≈ **${Math.floor(j / 160)}** lượt`,
      `🎫 **${fmt(num(m.current_rails_pass) ?? 0)}** Pass · ${trend(num(m.rails_rate))}`,
      `_Tháng trước ${fmt(num(m.last_hcoin) ?? 0)} jade · ${trend(num(m.hcoin_rate))}_`,
    );
  } else if (game === 'zzz') {
    const poly =
      num(
        (m.list ?? []).find((x: any) => x.data_type === 'PolychromesData')
          ?.count,
      ) ?? 0;
    quote.push(
      `💎 **${fmt(poly)}** Polychrome · ≈ **${Math.floor(poly / 160)}** lượt`,
    );
  }
  const parts = [`> ${quote.join('<br>')}`];
  const groups: any[] = (m.group_by ?? []).filter((g: any) => num(g.num));
  if (groups.length)
    parts.push(
      '',
      '<details><summary>Nguồn thu</summary>',
      '',
      '| Nguồn | Số | Tỉ lệ |',
      '|:--|--:|--:|',
      ...groups.map(
        (g) =>
          `| ${cell(String(g.action_name ?? g.action))} | **${fmt(num(g.num) ?? 0)}** | ${g.percent}% |`,
      ),
      '</details>',
    );
  return parts.join('\n');
}

// ─── Current status (/hoyolab info) ──────────────────────────

export interface IStatusInput {
  /** Daily check-in claimed today; null when unknown. */
  signed?: boolean | null;
  /** Daily note; null when it could not be read. */
  note?: any;
  /** Endgame modes; empty for games without them. */
  modes?: IEndgameMode[];
}

/** Current energy (resin / trailblaze power / battery): label and "cur/max · full in". */
export function energyParts(
  game: THoyoGame,
  note: any,
  nowSec: number,
  relative: (end: number, nowSec: number) => string,
): [string, string] | null {
  if (!(game in STAMINA_LABEL)) return null;
  const st = extractStamina(game as TNoteGame, note);
  if (!st) return null;
  const full = st.current >= st.max;
  const eta = full
    ? ' · ⚠️ Đầy'
    : st.secondsToFull
      ? ` · đầy ${relative(nowSec + st.secondsToFull, nowSec)}`
      : '';
  return [
    STAMINA_LABEL[game as TNoteGame],
    `**${st.current}/${st.max}**${eta}`,
  ];
}

const discordRel = (end: number) => `<t:${end}:R>`;

/** One account's daily, weekly and endgame state, done items included. */
export function statusLines(
  game: THoyoGame,
  s: IStatusInput,
  daily: (game: THoyoGame, note: any) => string | null,
): string[] {
  const lines: string[] = [];
  if (s.signed != null)
    lines.push(`✍️ Điểm danh: ${s.signed ? '✅ Đã nhận' : '❌ **Chưa nhận**'}`);
  if (s.note) {
    const en = energyParts(
      game,
      s.note,
      Math.floor(Date.now() / 1000),
      discordRel,
    );
    if (en) lines.push(`⚡ ${en[0]}: ${en[1]}`);
    lines.push(daily(game, s.note) ?? '🎯 Nhiệm vụ ngày: ✅ Xong');
    const week = weeklyItems(game, s.note);
    lines.push(
      week.length
        ? `**Việc tuần**\n${week.map(([e, l, p]) => `${e} ${l} · ${p}`).join('\n')}`
        : '🗓️ Việc tuần: ✅ Xong',
    );
  } else lines.push('-# Không đọc được note (cookie hoặc Battle Chronicle).');
  if (s.modes?.length)
    lines.push(
      `**Endgame**\n${s.modes
        .map((m) => {
          const maxed = m.max !== null && m.cur !== null && m.cur >= m.max;
          const progress = m.untouched
            ? '⚠️ Chưa đánh'
            : m.max !== null && m.cur !== null
              ? `${maxed ? '✅ ' : ''}**${m.cur}/${m.max}★**`
              : (m.detail ?? '');
          return `${m.emoji} ${m.name} · ${progress} · hết <t:${m.end}:R>`;
        })
        .join('\n')}`,
    );
  return lines;
}

export function statusCard(entries: TEntry[]): IHoyoCard | null {
  const withLines = entries.filter((e) => e.lines.length);
  if (!withLines.length) return null;
  return {
    title: '📊 Tình trạng hiện tại',
    games: groupByGame(withLines),
  };
}

/** Telegram rich status: a "today + week" table, then the endgame table. */
export function statusRich(
  game: THoyoGame,
  s: IStatusInput,
  daily: (game: THoyoGame, note: any) => string | null,
  nowSec = Math.floor(Date.now() / 1000),
): string {
  const rows: string[] = [];
  if (s.signed != null)
    rows.push(
      `| ✍️ Điểm danh | ${s.signed ? '✅ Đã nhận' : '❌ **Chưa nhận**'} |`,
    );
  const parts: string[] = [];
  if (s.note) {
    const en = energyParts(game, s.note, nowSec, timeLeft);
    if (en) rows.push(`| ⚡ ${cell(en[0])} | ${cell(en[1])} |`);
    const d = daily(game, s.note);
    rows.push(
      `| 🎯 Nhiệm vụ ngày | ${d ? cell(d.replace(/^\S+\s/, '')) : '✅ Xong'} |`,
    );
    const week = weeklyItems(game, s.note);
    if (week.length)
      week.forEach(([e, l, p]) =>
        rows.push(`| ${e} ${cell(l)} | ${cell(p)} |`),
      );
    else rows.push('| 🗓️ Việc tuần | ✅ Xong |');
  }
  if (rows.length)
    parts.push(['| Việc | Trạng thái |', '|:--|:--|', ...rows].join('\n'));
  if (!s.note)
    parts.push('_Không đọc được note (cookie hoặc Battle Chronicle)._');
  if (s.modes?.length) parts.push(endgameRich(s.modes, nowSec));
  return parts.join('\n\n');
}

/** What is left today/this week for one account; empty = all done. */
export function statusPending(
  s: IStatusInput,
  daily: string | null,
  weekly: number,
): string[] {
  const left: string[] = [];
  if (s.signed === false) left.push('Điểm danh');
  if (s.note && daily) left.push('Daily');
  if (s.note && weekly) left.push('Việc tuần');
  if (
    s.modes?.some(
      (m) => m.untouched || (m.max !== null && m.cur !== null && m.cur < m.max),
    )
  )
    left.push('Endgame');
  return left;
}

/** One overview line: game, account, done or what is left. */
export const statusOverviewLine = (
  game: THoyoGame,
  nickname: string,
  left: string[],
) =>
  `${GAME_STYLE[game].emoji} **${nickname}** · ${left.length ? `⏳ ${left.join(', ')}` : '✅ Done'}`;

/** Discord status sections (today, week, endgame), shown with separators. */
export function statusSections(
  game: THoyoGame,
  s: IStatusInput,
  daily: (game: THoyoGame, note: any) => string | null,
): string[] {
  const today: string[] = [];
  if (s.signed != null)
    today.push(
      `✍️ Điểm danh · ${s.signed ? '✅ Đã nhận' : '❌ **Chưa nhận**'}`,
    );
  if (s.note) {
    const en = energyParts(
      game,
      s.note,
      Math.floor(Date.now() / 1000),
      discordRel,
    );
    if (en) today.push(`⚡ ${en[0]} · ${en[1]}`);
    today.push(daily(game, s.note) ?? '🎯 Nhiệm vụ ngày · ✅ Xong');
  }
  const out: string[] = [];
  if (today.length) out.push(['-# HÔM NAY', ...today].join('\n'));
  if (s.note) {
    const week = weeklyItems(game, s.note);
    out.push(
      [
        '-# VIỆC TUẦN',
        ...(week.length
          ? week.map(([e, l, p]) => `${e} ${l} · ${p}`)
          : ['✅ Xong hết']),
      ].join('\n'),
    );
  } else out.push('-# Không đọc được note (cookie hoặc Battle Chronicle).');
  if (s.modes?.length)
    out.push(['-# ENDGAME', ...endgameLines(s.modes)].join('\n'));
  return out;
}

/** Endgame reminder stages: seconds left at which to remind. */
export const ENDGAME_STAGES = [3 * 86400, 2 * 86400, 86400, 6 * 3600];

/** Tightest stage already reached (index into ENDGAME_STAGES), or -1. */
export function endgameStage(end: number, nowSec: number): number {
  const left = end - nowSec;
  let stage = -1;
  ENDGAME_STAGES.forEach((s, i) => {
    if (left > 0 && left <= s) stage = i;
  });
  return stage;
}

/**
 * When to look at an account's endgame again: the next stage boundary of
 * any unfinished mode (e.g. 2 d 6 h left → in 1 d 6 h, at "1 day left"),
 * or in a day when nothing is pending (to see new seasons). A stage less
 * than 12 h away is skipped (2 d 6 h left → straight to "1 day left"),
 * except the last one.
 */
export function endgameNextCheck(
  modes: IEndgameMode[],
  nowSec: number,
): number {
  const times: number[] = [];
  for (const m of modes) {
    const maxed = m.max !== null && m.cur !== null && m.cur >= m.max;
    if ((maxed && !m.untouched) || m.end <= nowSec) continue;
    const t = ENDGAME_STAGES.map((s) => m.end - s).find(
      (x, i) =>
        x > nowSec &&
        (x - nowSec >= 12 * 3600 || i === ENDGAME_STAGES.length - 1),
    );
    if (t !== undefined) times.push(t);
  }
  return times.length ? Math.min(...times) : nowSec + 86400;
}

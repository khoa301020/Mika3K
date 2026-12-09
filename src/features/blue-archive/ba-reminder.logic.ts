import type { CurrentEvent, CurrentRaid, Region } from './types/config';

/** Servers that get reminders (SchaleDB `config.Regions[].Name`). */
export const REMINDER_REGIONS = ['Jp', 'Global'] as const;
export type TReminderRegion = (typeof REMINDER_REGIONS)[number];

export const REGION_LABEL: Record<TReminderRegion, string> = {
  Jp: 'JP',
  Global: 'Global',
};

/**
 * Daily reset hour (UTC) per server: both reset at 04:00 JST = 19:00 UTC,
 * which is also when SchaleDB's raid `end` timestamps fall.
 */
export const DAILY_RESET_UTC_HOUR: Record<TReminderRegion, number> = {
  Jp: 19,
  Global: 19,
};

const HOUR = 3600;
const DAY = 24 * HOUR;

/** Daily reminder: this long before the server's daily reset. */
export const DAILY_LEAD = 4 * HOUR;
/** Event: reminders this long before it ends. */
export const EVENT_LEADS = [DAY, 2 * HOUR];
/** Stockpiled-ticket raids: reminders this long before they end. */
export const STOCKPILE_LEADS = [2 * DAY, DAY];
/**
 * A milestone still fires if the bot was down when it passed, but only this
 * long after; past that the reminder is stale.
 */
export const GRACE = HOUR;

/** Raids whose attempts refill each day (unused ones are lost at reset). */
export const DAILY_RAID_TYPES = ['TimeAttack', 'WorldRaid'];
/**
 * Everything else (Total Assault `Raid`, Grand Assault `EliminateRaid`,
 * `MultiFloorRaid`) keeps unused tickets until the season ends.
 */
export const isDailyRaid = (raid: CurrentRaid) =>
  DAILY_RAID_TYPES.includes(raid.type);

export type TReminderKind = 'event' | 'raidDaily' | 'raidEnd';

export interface IReminder {
  /** Unique per (server, item, milestone): the dedupe key stored in Mongo. */
  key: string;
  region: TReminderRegion;
  kind: TReminderKind;
  /** Unix seconds the milestone was due. */
  fireAt: number;
  /** Seconds before `end` at `fireAt` (the lead), or before reset for daily. */
  lead: number;
  item: CurrentEvent | CurrentRaid;
}

const due = (fireAt: number, now: number) =>
  fireAt <= now && now - fireAt < GRACE;

/** Most recent daily reminder time (reset - lead) at or before `now`. */
export function lastDailyFireAt(region: TReminderRegion, now: number): number {
  const offset = DAILY_RESET_UTC_HOUR[region] * HOUR - DAILY_LEAD;
  return Math.floor((now - offset) / DAY) * DAY + offset;
}

/** Reminders due at `now` (unix seconds) for one server. */
export function dueReminders(
  name: TReminderRegion,
  region: Pick<Region, 'CurrentEvents' | 'CurrentRaid'>,
  now: number,
): IReminder[] {
  const out: IReminder[] = [];
  const add = (
    kind: TReminderKind,
    item: CurrentEvent | CurrentRaid,
    id: string,
    leads: number[],
  ) => {
    for (const lead of leads) {
      const fireAt = item.end - lead;
      // Skip milestones that came before the item started.
      if (fireAt < item.start || !due(fireAt, now) || now >= item.end) continue;
      out.push({
        key: `${name}:${kind}:${id}:${item.start}:${lead}`,
        region: name,
        kind,
        fireAt,
        lead,
        item,
      });
    }
  };

  for (const ev of region.CurrentEvents ?? []) {
    add('event', ev, String(ev.event), EVENT_LEADS);
  }
  for (const raid of region.CurrentRaid ?? []) {
    const id = `${raid.type}-${raid.raid}`;
    if (!isDailyRaid(raid)) {
      add('raidEnd', raid, id, STOCKPILE_LEADS);
      continue;
    }
    const fireAt = lastDailyFireAt(name, now);
    if (fireAt < raid.start || fireAt >= raid.end || !due(fireAt, now)) {
      continue;
    }
    out.push({
      key: `${name}:raidDaily:${id}:${raid.start}:${fireAt}`,
      region: name,
      kind: 'raidDaily',
      fireAt,
      lead: DAILY_LEAD,
      item: raid,
    });
  }
  return out;
}

/** "1 ngày", "2 tiếng", "4 tiếng"... */
export function formatLead(seconds: number): string {
  if (seconds % DAY === 0) return `${seconds / DAY} ngày`;
  return `${Math.round(seconds / HOUR)} tiếng`;
}

/** Display name for an event id; reruns are `10` + original id. */
export function eventName(
  id: number,
  names: Record<string, string> | undefined,
): string {
  const s = String(id);
  const rerun = s.length >= 5 && s.startsWith('10');
  const base = rerun ? s.slice(2) : s;
  const name = names?.[base] ?? `Event ${base}`;
  return rerun ? `[Rerun] ${name}` : name;
}

export const RAID_TYPE_LABEL: Record<string, string> = {
  Raid: 'Total Assault',
  EliminateRaid: 'Grand Assault',
  TimeAttack: 'Joint Firing Drill',
  WorldRaid: 'World Raid',
  MultiFloorRaid: 'Final Restriction Release',
};

export interface IReminderContent {
  accent: number;
  heading: string;
  title: string;
  lead: string;
  end: number;
  tip: string;
}

const KIND_STYLE: Record<
  TReminderKind,
  { accent: number; heading: string; tip: string }
> = {
  event: {
    accent: 0xf5a623,
    heading: '⏰ Sự kiện sắp kết thúc',
    tip: 'Nhớ đổi hết shop và làm nốt nhiệm vụ!',
  },
  raidEnd: {
    accent: 0xe5484d,
    heading: '⚔️ Raid sắp kết thúc',
    tip: 'Nhớ dùng hết vé đang dồn!',
  },
  raidDaily: {
    accent: 0x3e8ed0,
    heading: '🎯 Sắp reset ngày',
    tip: 'Nhớ đánh hết lượt hôm nay, lượt thừa sẽ mất khi reset.',
  },
};

/** Platform-neutral content of one reminder. */
export function reminderContent(r: IReminder, title: string): IReminderContent {
  const style = KIND_STYLE[r.kind];
  return {
    accent: style.accent,
    heading: `${style.heading} · ${REGION_LABEL[r.region]}`,
    title,
    lead:
      r.kind === 'raidDaily'
        ? `Còn ${formatLead(r.lead)} nữa reset ngày`
        : `Còn ${formatLead(r.lead)}`,
    end: r.item.end,
    tip: style.tip,
  };
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const fmtVn = (unix: number) =>
  new Date(unix * 1000).toLocaleString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
  });

/** Discord Components V2 text blocks: heading, body, footnote. */
export function reminderDiscordTexts(c: IReminderContent): string[] {
  return [
    `### ${c.heading}`,
    `**${c.title}**
${c.lead} · kết thúc <t:${c.end}:R> (<t:${c.end}:f>)`,
    `-# ${c.tip}`,
  ];
}

/** Telegram rich message (Bot API 10.1) HTML, for `sendRich`. */
export function reminderTelegramHtml(c: IReminderContent): string {
  const tm = (f: string) =>
    `<tg-time unix="${c.end}" format="${f}">${fmtVn(c.end)}</tg-time>`;
  return (
    `<h3>${escapeHtml(c.heading)}</h3>` +
    `<p><b>${escapeHtml(c.title)}</b><br/>${escapeHtml(c.lead)} · kết thúc ${tm('r')} (${tm('wdt')})</p>` +
    `<aside>${escapeHtml(c.tip)}</aside>`
  );
}

/** Parse a server argument: jp | global | all. */
export function parseRegions(arg: string | undefined): TReminderRegion[] {
  switch ((arg ?? '').toLowerCase()) {
    case 'jp':
      return ['Jp'];
    case 'global':
    case 'gl':
      return ['Global'];
    case 'all':
    case '':
      return [...REMINDER_REGIONS];
    default:
      return [];
  }
}

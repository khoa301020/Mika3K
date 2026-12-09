/**
 * Reminder time parsing, in Vietnam time (UTC+7, no DST, so a fixed offset
 * is exact).
 *
 * Accepted (case and accents optional where noted):
 *   relative   10m, 2h30m, 1d, 1w, 15 phút, 2 tiếng, 3 ngày
 *   clock      20:30, 20h30, 8h, 8g, 9h sáng, 8h tối, 3h chiều
 *   day        nay / hôm nay, mai / ngày mai, mốt / ngày kia,
 *              thứ 2…thứ 7, t2…t7, cn / chủ nhật, 25/12, 25/12/2027
 *   repeat     hằng ngày / mỗi ngày / daily, hằng tuần / mỗi tuần / weekly
 * combined freely: "mai 9h", "thứ 6 20:30", "hằng ngày 7h", "25/12 8h tối".
 */

export type ReminderRepeat = 'daily' | 'weekly';

export interface ParsedWhen {
  at: Date;
  repeat?: ReminderRepeat;
}

const VN_OFFSET_MS = 7 * 3600_000;
const MINUTE = 60_000;
const DAY = 24 * 3600_000;
/** Hour used when only a day is given ("mai"). */
const DEFAULT_HOUR = 9;

export const REPEAT_MS: Record<ReminderRepeat, number> = {
  daily: DAY,
  weekly: 7 * DAY,
};

/** Calendar fields of `d` in Vietnam time. */
export function vnParts(d: Date) {
  const v = new Date(d.getTime() + VN_OFFSET_MS);
  return {
    year: v.getUTCFullYear(),
    month: v.getUTCMonth(),
    day: v.getUTCDate(),
    weekday: v.getUTCDay(),
    hour: v.getUTCHours(),
    minute: v.getUTCMinutes(),
  };
}

/** A Vietnam wall-clock time as an instant (fields may overflow). */
export function fromVn(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
): Date {
  return new Date(Date.UTC(year, month, day, hour, minute) - VN_OFFSET_MS);
}

/** "thứ 6, 12/12 20:30" in Vietnam time. */
export function formatVn(d: Date): string {
  const p = vnParts(d);
  const pad = (n: number) => String(n).padStart(2, '0');
  const wd = p.weekday === 0 ? 'CN' : `thứ ${p.weekday + 1}`;
  return `${wd}, ${pad(p.day)}/${pad(p.month + 1)} ${pad(p.hour)}:${pad(p.minute)}`;
}

/** "5 phút", "2 giờ 5 phút", "3 ngày" */
export function formatDuration(ms: number): string {
  const mins = Math.max(1, Math.round(ms / MINUTE));
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  const parts: string[] = [];
  if (d) parts.push(`${d} ngày`);
  if (h) parts.push(`${h} giờ`);
  if (m && !d) parts.push(`${m} phút`);
  return parts.join(' ') || '1 phút';
}

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .trim();

const UNIT_MS: Record<string, number> = {
  m: MINUTE,
  p: MINUTE,
  ph: MINUTE,
  phut: MINUTE,
  min: MINUTE,
  mins: MINUTE,
  h: 60 * MINUTE,
  g: 60 * MINUTE,
  gio: 60 * MINUTE,
  tieng: 60 * MINUTE,
  hr: 60 * MINUTE,
  d: DAY,
  ngay: DAY,
  day: DAY,
  days: DAY,
  w: 7 * DAY,
  tuan: 7 * DAY,
};

/**
 * Parse the whole string as a time. Returns null when any part is not
 * understood, or when the result is not in the future.
 */
export function parseWhen(input: string, now = new Date()): ParsedWhen | null {
  let s = ` ${fold(input).replace(/,/g, ' ')} `;
  let repeat: ReminderRepeat | undefined;

  const take = (re: RegExp): RegExpExecArray | null => {
    const m = re.exec(s);
    if (m) s = s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length);
    return m;
  };

  if (take(/ (?:hang|moi) ngay | daily | every ?day /)) repeat = 'daily';
  else if (take(/ (?:hang|moi) tuan | weekly | every ?week /))
    repeat = 'weekly';

  // "lúc 8h" is always a clock time.
  const at8 = !!take(/ luc /);

  // Relative: one or more "<n><unit>" with nothing else. A lone "8h" is
  // 8 hours from now, unless it repeats ("hằng ngày 8h") or follows "lúc".
  const rel = s.trim().replace(/\s+/g, ' ');
  if (!repeat && !at8 && rel && /^(?:\d+ ?[a-z]+ ?)+$/.test(rel)) {
    let ms = 0;
    const re = /(\d+) ?([a-z]+)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(rel))) {
      const unit = UNIT_MS[m[2]];
      if (!unit) {
        ms = -1;
        break;
      }
      ms += Number(m[1]) * unit;
    }
    if (ms >= MINUTE) {
      return { at: new Date(now.getTime() + ms), repeat };
    }
    if (ms !== -1) return null;
  }

  // Clock time.
  let hour: number | undefined;
  let minute = 0;
  const clock =
    take(/ (\d{1,2}):(\d{2}) /) ??
    take(/ (\d{1,2}) ?[hg](?:(\d{2})(?:p|ph)?)? /) ??
    take(/ (\d{1,2}) ?gio(?: ?(\d{1,2}) ?(?:p|ph|phut)?)? /);
  if (clock) {
    hour = Number(clock[1]);
    minute = clock[2] ? Number(clock[2]) : 0;
    const period = take(/ (sang|trua|chieu|toi|dem|am|pm) /)?.[1];
    if (period && hour <= 12) {
      if (['chieu', 'toi', 'pm'].includes(period) && hour < 12) hour += 12;
      else if (period === 'trua' && hour < 11) hour += 12;
      else if (period === 'dem' && hour === 12) hour = 0;
      else if ((period === 'sang' || period === 'am') && hour === 12) hour = 0;
    }
    if (hour > 23 || minute > 59) return null;
  }

  // Day.
  const today = vnParts(now);
  let base: { year: number; month: number; day: number } | undefined;
  let weekday: number | undefined;
  const dayOffset = (n: number) => ({
    year: today.year,
    month: today.month,
    day: today.day + n,
  });

  let m: RegExpExecArray | null;
  if (take(/ (?:hom )?nay /)) base = dayOffset(0);
  else if (take(/ (?:ngay )?mai /)) base = dayOffset(1);
  else if (take(/ (?:ngay kia|mot) /)) base = dayOffset(2);
  else if (take(/ (?:chu nhat|cn) /)) weekday = 0;
  else if ((m = take(/ (?:thu ?|t)([2-7]) /))) weekday = Number(m[1]) - 1;
  else if ((m = take(/ (\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))? /))) {
    const d = Number(m[1]);
    const mo = Number(m[2]) - 1;
    if (d < 1 || d > 31 || mo < 0 || mo > 11) return null;
    let year = m[3] ? Number(m[3]) : today.year;
    if (year < 100) year += 2000;
    base = { year, month: mo, day: d };
    if (!m[3] && fromVn(year, mo, d, 23, 59) <= now) base.year++;
  }

  if (s.trim()) return null; // something not understood
  if (hour === undefined && !base && weekday === undefined) return null;

  const h = hour ?? DEFAULT_HOUR;
  let at: Date;
  if (weekday !== undefined) {
    let add = (weekday - today.weekday + 7) % 7;
    at = fromVn(today.year, today.month, today.day + add, h, minute);
    if (at <= now) {
      add += 7;
      at = fromVn(today.year, today.month, today.day + add, h, minute);
    }
  } else if (base) {
    at = fromVn(base.year, base.month, base.day, h, minute);
  } else {
    at = fromVn(today.year, today.month, today.day, h, minute);
    if (at <= now) at = new Date(at.getTime() + DAY);
  }

  if (at <= now) return null;
  return { at, repeat };
}

/**
 * Split "mai 9h đi chợ" into the time and the message: the longest leading
 * run of words that parses as a time. Text after a "|" is always the message.
 */
export function splitWhen(
  input: string,
  now = new Date(),
): { when: ParsedWhen; message: string } | null {
  const bar = input.indexOf('|');
  if (bar >= 0) {
    const when = parseWhen(input.slice(0, bar), now);
    const message = input.slice(bar + 1).trim();
    return when && message ? { when, message } : null;
  }
  const words = input.trim().split(/\s+/);
  for (let n = Math.min(words.length - 1, 6); n >= 1; n--) {
    const when = parseWhen(words.slice(0, n).join(' '), now);
    if (when) return { when, message: words.slice(n).join(' ') };
  }
  return null;
}

/** The next time a repeating reminder fires after `now`. */
export function nextOccurrence(
  at: Date,
  repeat: ReminderRepeat,
  now = new Date(),
): Date {
  const step = REPEAT_MS[repeat];
  const behind = Math.max(0, now.getTime() - at.getTime());
  const steps = Math.floor(behind / step) + 1;
  return new Date(at.getTime() + steps * step);
}

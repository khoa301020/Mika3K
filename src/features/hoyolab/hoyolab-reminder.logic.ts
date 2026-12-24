import type { THoyoGame } from './types/hoyolab';
import { progressBar } from './hoyolab-card';

export type TNoteGame = Extract<THoyoGame, 'genshin' | 'hsr' | 'zzz'>;
export const NOTE_GAMES: TNoteGame[] = ['genshin', 'hsr', 'zzz'];

export interface IReminderSettings {
  enabled: boolean;
  /** Per-game stamina threshold; missing = max - 10. */
  thresholds?: Partial<Record<TNoteGame, number | null>>;
  expeditions: boolean;
  realmCurrency: boolean;
  /** Redeem new codes from hoyo-codes automatically. */
  autoRedeem?: boolean;
  /** Reminders 3 h and 30 min before the reset when dailies are not done. */
  dailyTasks?: boolean;
}

/** Which alerts were already sent for the current fill cycle of one account. */
export interface IReminderState {
  stamina?: boolean;
  expeditions?: boolean;
  realmCurrency?: boolean;
  /** Unix seconds: skip reading the note before this (see nextCheckAt). */
  checkAt?: number;
}

export const DEFAULT_REMINDER_SETTINGS: IReminderSettings = {
  enabled: true,
  thresholds: {},
  expeditions: true,
  realmCurrency: true,
  autoRedeem: true,
  dailyTasks: true,
};

export const STAMINA_LABEL: Record<TNoteGame, string> = {
  genshin: 'Original Resin',
  hsr: 'Trailblaze Power',
  zzz: 'Battery Charge',
};

export interface IStamina {
  current: number;
  max: number;
  /** Seconds until full, if the API gives it. */
  secondsToFull: number | null;
}

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? parseInt(v, 10) : (v as number);
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};

/** Read stamina from a real-time note payload (the `data` of the response). */
export function extractStamina(game: TNoteGame, note: any): IStamina | null {
  if (!note) return null;
  let current: number | null;
  let max: number | null;
  let seconds: number | null;
  switch (game) {
    case 'genshin':
      current = num(note.current_resin);
      max = num(note.max_resin);
      seconds = num(note.resin_recovery_time);
      break;
    case 'hsr':
      current = num(note.current_stamina);
      max = num(note.max_stamina);
      seconds = num(note.stamina_recover_time);
      break;
    case 'zzz': {
      const energy = note.energy ?? {};
      const progress = energy.progress ?? energy;
      current = num(progress.current);
      max = num(progress.max);
      seconds = num(energy.restore);
      break;
    }
  }
  if (current === null || max === null || max <= 0) return null;
  return { current, max, secondsToFull: seconds };
}

export function staminaThreshold(
  game: TNoteGame,
  max: number,
  settings: IReminderSettings,
): number {
  const custom = settings.thresholds?.[game];
  if (typeof custom === 'number' && custom > 0) return Math.min(custom, max);
  return Math.max(1, max - 10);
}

/** True when the account has expeditions/assignments and all are finished. */
export function expeditionsAllDone(game: TNoteGame, note: any): boolean {
  if (game === 'zzz') return false;
  const list: Array<{ status?: string }> = note?.expeditions ?? [];
  return list.length > 0 && list.every((e) => e?.status === 'Finished');
}

export function realmCurrencyCapped(game: TNoteGame, note: any): boolean {
  if (game !== 'genshin') return false;
  const cur = num(note?.current_home_coin);
  const max = num(note?.max_home_coin);
  return cur !== null && max !== null && max > 0 && cur >= max;
}

const MIN_CHECK_SEC = 25 * 60;
const MAX_CHECK_SEC = 3 * 3600;

/**
 * When the note is next worth reading: shortly before stamina reaches the
 * alert threshold, expeditions finish or Realm Currency caps (hoyo-buddy
 * style), between 25 min and 3 h from now. Avoids polling every 30 min
 * while nothing can trigger.
 */
export function nextCheckAt(
  game: TNoteGame,
  note: any,
  settings: IReminderSettings,
  nowSec = Math.floor(Date.now() / 1000),
): number {
  const waits: number[] = [];
  const s = extractStamina(game, note);
  if (s && s.secondsToFull !== null && s.max > s.current) {
    const t = staminaThreshold(game, s.max, settings);
    if (s.current < t)
      waits.push((s.secondsToFull * (t - s.current)) / (s.max - s.current));
  }
  if (settings.expeditions && game !== 'zzz') {
    const left = (note?.expeditions ?? [])
      .map((e: any) => num(e?.remained_time ?? e?.remaining_time))
      .filter((n: number | null): n is number => n !== null && n > 0);
    if (left.length) waits.push(Math.max(...left));
  }
  if (settings.realmCurrency && game === 'genshin') {
    const t = num(note?.home_coin_recovery_time);
    if (t !== null && t > 0) waits.push(t);
  }
  const wait = waits.length ? Math.min(...waits) - 10 * 60 : MAX_CHECK_SEC;
  return (
    nowSec + Math.round(Math.min(MAX_CHECK_SEC, Math.max(MIN_CHECK_SEC, wait)))
  );
}

export interface IReminderEvaluation {
  alerts: string[];
  next: IReminderState;
}

/**
 * Decide which alerts to send for one account. Each alert fires once per
 * cycle: it re-arms only after the condition goes false again (stamina spent
 * below the threshold, new expeditions sent, currency collected).
 */
export function evaluateReminders(
  game: TNoteGame,
  note: any,
  settings: IReminderSettings,
  prev: IReminderState = {},
  nowSec = Math.floor(Date.now() / 1000),
): IReminderEvaluation {
  const alerts: string[] = [];
  const next: IReminderState = { ...prev };
  if (!settings.enabled) return { alerts, next };

  const stamina = extractStamina(game, note);
  if (stamina) {
    const threshold = staminaThreshold(game, stamina.max, settings);
    const reached = stamina.current >= threshold;
    if (reached && !prev.stamina) {
      const eta =
        stamina.current >= stamina.max
          ? ' · **đã đầy!**'
          : stamina.secondsToFull
            ? ` · đầy <t:${nowSec + stamina.secondsToFull}:R>`
            : '';
      alerts.push(
        `⚡ ${STAMINA_LABEL[game]} ${progressBar(stamina.current, stamina.max)} **${stamina.current}/${stamina.max}**${eta}`,
      );
    }
    next.stamina = reached;
  }

  if (settings.expeditions) {
    const done = expeditionsAllDone(game, note);
    if (done && !prev.expeditions)
      alerts.push(
        game === 'hsr'
          ? '🧭 Assignment đã xong hết'
          : '🧭 Expedition đã xong hết',
      );
    next.expeditions = done;
  }

  if (settings.realmCurrency) {
    const capped = realmCurrencyCapped(game, note);
    if (capped && !prev.realmCurrency)
      alerts.push(
        `🏠 Realm Currency **${note.current_home_coin}/${note.max_home_coin}** · đã đầy`,
      );
    next.realmCurrency = capped;
  }

  next.checkAt = nextCheckAt(game, note, settings, nowSec);
  return { alerts, next };
}

/** retcodes HoYoLAB uses for a dead or logged-out cookie. */
export const COOKIE_EXPIRED_RETCODES = new Set([-100, 10001, 10103]);
export const isCookieExpiredRetcode = (code: unknown): boolean =>
  typeof code === 'number' && COOKIE_EXPIRED_RETCODES.has(code);

/**
 * Redeem answers -1071 when cookie_token_v2 is stale. HoYoLAB web rotates
 * that token while ltoken_v2 (check-in, notes) keeps working, so this only
 * stops redeeming, not the whole account.
 */
export const isRedeemLoginRetcode = (code: unknown): boolean => code === -1071;

/**
 * Whether to try reviving an expired login now: every 30 min for the first
 * 2 h, then every 2 h until a day has passed, every 6 h until 3 days, then
 * once a day.
 */
export function revalidateDue(
  expiredAt: Date | string,
  lastTry: number | undefined,
  now = Date.now(),
): boolean {
  if (lastTry === undefined) return true;
  const age = now - new Date(expiredAt).getTime();
  const h = 3600_000;
  const gap =
    age < 2 * h ? h / 2 : age < 24 * h ? 2 * h : age < 72 * h ? 6 * h : 24 * h;
  // 1 min slack: cron ticks are not exactly 30 min apart.
  return now - lastTry >= gap - 60_000;
}

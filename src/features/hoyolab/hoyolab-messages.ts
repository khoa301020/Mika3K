import { resetLabel, THoyoServer } from './hoyolab-server';
import type { TNoteGame } from './hoyolab-reminder.logic';
import type { THoyoGame } from './types/hoyolab';
import {
  groupByGame,
  IHoyoCard,
  IHoyoCardAccount,
  progressBar,
} from './hoyolab-card';

/** Discord-markdown messages; Telegram gets them via discordToTelegramHtml. */

export interface IAccountLabel {
  game: THoyoGame;
  nickname: string;
  uid: string;
}

// ─── Auto-redeem ─────────────────────────────────────────────

export type TRedeemOutcome = 'ok' | 'used' | 'expired' | 'invalid' | 'error';

/** HoYoverse webExchangeCdkey retcodes. */
export function classifyRedeemRetcode(code: number): TRedeemOutcome {
  if (code === 0) return 'ok';
  if (code === -2017 || code === -2018) return 'used';
  if (code === -2001) return 'expired';
  if (code === -2003 || code === -2004) return 'invalid';
  return 'error';
}

/** Worth retrying next run (network, rate limit); everything else is final. */
export const isTransientRedeem = (code: number): boolean =>
  code === -1 || code === -2016;

/** Codes not yet tried for an account, in API order. */
export function pendingCodes<T extends { code: string }>(
  active: T[],
  tried: string[] = [],
): T[] {
  const seen = new Set(tried.map((c) => c.toUpperCase()));
  return active.filter((c) => !seen.has(c.code.toUpperCase()));
}

/** "Primogem*60;Mora*10000" → "Primogem ×60, Mora ×10000". */
export function formatRewards(rewards?: string | null): string {
  if (!rewards) return '';
  return rewards
    .split(';')
    .map((r) => r.trim().replace(/\*\s*([\d,.]+)$/, ' ×$1'))
    .filter(Boolean)
    .join(', ');
}

export interface IRedeemLine {
  code: string;
  outcome: TRedeemOutcome;
  rewards?: string | null;
  message?: string;
}

export interface IRedeemAccountReport extends IAccountLabel {
  lines: IRedeemLine[];
}

/**
 * One card for a run. Used/expired/invalid codes are dropped: they are
 * noise. Returns null when nothing is worth telling.
 */
export function buildRedeemSummary(
  reports: IRedeemAccountReport[],
): IHoyoCard | null {
  const entries = reports
    .map((r) => ({
      game: r.game,
      nickname: r.nickname,
      uid: r.uid,
      lines: r.lines
        .filter((l) => l.outcome === 'ok' || l.outcome === 'error')
        .map((l) =>
          l.outcome === 'ok'
            ? `✅ \`${l.code}\`${l.rewards ? `\n-# ${formatRewards(l.rewards)}` : ''}`
            : `⚠️ \`${l.code}\` · ${l.message || 'Lỗi không rõ'}`,
        ),
    }))
    .filter((e) => e.lines.length);
  if (!entries.length) return null;
  return { title: '🎁 Đã nhập code mới', games: groupByGame(entries) };
}

// ─── Daily tasks ─────────────────────────────────────────────

const n = (v: unknown): number | null => {
  const x = typeof v === 'string' ? parseInt(v, 10) : (v as number);
  return typeof x === 'number' && Number.isFinite(x) ? x : null;
};

/** What is left of today's dailies, or null when done / unknown. */
export function dailyTaskStatus(game: TNoteGame, note: any): string | null {
  if (!note) return null;
  switch (game) {
    case 'genshin': {
      const d = note.daily_task ?? {};
      const done = n(d.finished_num ?? note.finished_task_num);
      const total = n(d.total_num ?? note.total_task_num);
      const claimed = !!(
        d.is_extra_task_reward_received ?? note.is_extra_task_reward_received
      );
      if (done === null || total === null || total <= 0) return null;
      if (done >= total && claimed) return null;
      return done >= total
        ? `🎯 Nhiệm vụ ${progressBar(done, total)} **${done}/${total}**\n-# Chưa nhận thưởng ở Katheryne`
        : `🎯 Nhiệm vụ ${progressBar(done, total)} **${done}/${total}**`;
    }
    case 'hsr': {
      const cur = n(note.current_train_score);
      const max = n(note.max_train_score);
      if (cur === null || max === null || max <= 0 || cur >= max) return null;
      return `🎯 Daily Training ${progressBar(cur, max)} **${cur}/${max}**`;
    }
    case 'zzz': {
      const cur = n(note.vitality?.current);
      const max = n(note.vitality?.max);
      if (cur === null || max === null || max <= 0 || cur >= max) return null;
      return `🎯 Engagement ${progressBar(cur, max)} **${cur}/${max}**`;
    }
  }
}

export interface IDailyTaskItem extends IAccountLabel {
  status: string;
  /** Default Asia. */
  server?: THoyoServer;
}

export function buildDailyTaskReminder(
  items: IDailyTaskItem[],
): IHoyoCard | null {
  if (!items.length) return null;
  const servers = [...new Set(items.map((i) => i.server ?? 'asia'))];
  return {
    title: '📋 Nhiệm vụ ngày chưa xong',
    games: groupByGame(items.map((i) => ({ ...i, lines: [i.status] }))),
    footer: `Reset lúc ${servers.map(resetLabel).join(', ')}, giờ VN`,
  };
}

// ─── Stamina / expedition reminders ──────────────────────────

export function staminaCard(
  entries: Array<IHoyoCardAccount & { game: THoyoGame }>,
): IHoyoCard {
  return { title: '🔔 Nhắc nhở HoYoLAB', games: groupByGame(entries) };
}

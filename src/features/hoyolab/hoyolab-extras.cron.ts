import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import {
  HoyolabNotifier,
  resolveVia,
  THoyoNotifyKind,
} from './hoyolab.notifier';
import { HoyolabService } from './hoyolab.service';
import { HoyolabRecordService } from './hoyolab-record.service';
import {
  diaryCard,
  diaryLines,
  diaryRich,
  endgameCard,
  endgameDue,
  endgameStage,
  ENDGAME_STAGES,
  endgameLines,
  endgameRich,
  genshinEndgame,
  hsrEndgame,
  IEndgameMode,
  weeklyCard,
  weeklyRich,
  weeklyStatus,
} from './hoyolab-extras.messages';
import type { HoyolabDocument } from './hoyolab.schema';
import type { IHoYoLABGameAccount, THoyoGame } from './types/hoyolab';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const TZ = { timeZone: 'Asia/Ho_Chi_Minh' };

/** Live accounts of a user (expired cookies are left to the main cron). */
function liveAccounts(user: HoyolabDocument) {
  return (user.hoyoUsers ?? [])
    .filter((h) => !h.cookieExpiredNotifiedAt)
    .flatMap((h) =>
      (h.gameAccounts ?? []).map((a) => ({ a, cookie: h.cookieString })),
    );
}

/** Weekly content, endgame season end and monthly income notices. */
@Injectable()
export class HoyolabExtrasCron {
  private readonly logger = new Logger(HoyolabExtrasCron.name);
  private running = new Set<string>();

  constructor(
    private readonly hoyolabService: HoyolabService,
    private readonly record: HoyolabRecordService,
    private readonly notifier: HoyolabNotifier,
  ) {}

  private async once(name: string, job: () => Promise<void>) {
    if (this.running.has(name)) return;
    this.running.add(name);
    try {
      await job();
    } catch (e) {
      this.logger.error(`HoYoLAB ${name} failed`, e);
    } finally {
      this.running.delete(name);
    }
  }

  private async users(kind: THoyoNotifyKind) {
    return (await this.hoyolabService.getAllUsers()).filter(
      (u) => resolveVia(u, kind) !== 'none',
    );
  }

  // Sunday evening: weekly reset is Monday 04:00 server time (03:00 VN).
  @Cron('0 0 20 * * 0', TZ)
  handleWeekly() {
    return this.once('weekly', () => this.runWeekly());
  }

  async runWeekly() {
    for (const user of await this.users('weekly')) {
      const entries = [];
      for (const { a, cookie } of liveAccounts(user)) {
        if (!['genshin', 'hsr', 'zzz'].includes(a.game!)) continue;
        try {
          const note = (await this.hoyolabService.getNote(a, cookie)).data;
          entries.push({
            game: a.game as THoyoGame,
            nickname: a.nickname,
            uid: a.game_uid,
            lines: weeklyStatus(a.game!, note),
            rich: weeklyRich(a.game!, note),
          });
        } catch {
          /* skipped: cookie or API problem */
        }
        await sleep(1500);
      }
      const card = weeklyCard(entries);
      if (card) await this.notifier.send(user, 'weekly', card);
    }
  }

  // Hourly; each unfinished mode is reminded at 3 days, 2 days, 1 day and
  // 6 hours left. Accounts are only fetched when a known season end is
  // about to cross a stage (or once a day, to learn new seasons).
  @Cron('0 0 * * * *', TZ)
  handleEndgame() {
    return this.once('endgame', () => this.runEndgame());
  }

  /** Earliest known season end per account (game:uid), from the last fetch. */
  private readonly endgameEnds = new Map<string, number[]>();

  private endgameFetchDue(key: string, nowSec: number, hour: number) {
    const ends = this.endgameEnds.get(key);
    if (!ends || hour === 20) return true;
    return ends.some((end) => {
      const left = end - nowSec;
      return ENDGAME_STAGES.some((s) => left > s - 3600 && left <= s);
    });
  }

  async runEndgame() {
    const now = Math.floor(Date.now() / 1000);
    const hour = Number(
      new Date().toLocaleString('en-US', {
        timeZone: TZ.timeZone,
        hour: 'numeric',
        hour12: false,
      }),
    );
    for (const user of await this.users('endgame')) {
      const sent = Object.fromEntries(
        Object.entries(user.endgameNotified ?? {}).filter(([, e]) => e > now),
      );
      const entries = [];
      for (const { a, cookie } of liveAccounts(user)) {
        const acc = `${a.game}:${a.game_uid}`;
        if (!this.endgameFetchDue(acc, now, hour)) continue;
        const modes = await this.endgameModes(a, cookie);
        this.endgameEnds.set(
          acc,
          modes.map((m) => m.end),
        );
        const due = endgameDue(modes, now).filter((m) => {
          const stage = endgameStage(m.end, now);
          return stage >= 0 && !sent[`${this.endgameKey(a, m)}:${stage}`];
        });
        await sleep(1500);
        if (!due.length) continue;
        for (const m of due)
          for (let i = 0; i <= endgameStage(m.end, now); i++)
            sent[`${this.endgameKey(a, m)}:${i}`] = m.end;
        entries.push({
          game: a.game as THoyoGame,
          nickname: a.nickname,
          uid: a.game_uid,
          lines: endgameLines(due),
          rich: endgameRich(due, now),
        });
      }
      const card = endgameCard(entries, true);
      if (card && (await this.notifier.send(user, 'endgame', card)))
        await this.hoyolabService.saveEndgameNotified(user.userId, sent);
    }
  }

  private endgameKey(a: IHoYoLABGameAccount, m: IEndgameMode) {
    return `${a.game}:${a.game_uid}:${m.name}`;
  }

  private async endgameModes(
    a: IHoYoLABGameAccount,
    cookie: string,
  ): Promise<IEndgameMode[]> {
    try {
      if (a.game === 'genshin') {
        const d = await this.record.genshinEndgame(a, cookie);
        return genshinEndgame(d.abyss, d.theater, d.stygian);
      }
      if (a.game === 'hsr') {
        const d = await this.record.hsrEndgame(a, cookie);
        return hsrEndgame(d.moc, d.pf, d.as);
      }
    } catch {
      /* skipped */
    }
    return [];
  }

  // 1st of the month: last month's income.
  @Cron('0 0 9 1 * *', TZ)
  handleDiary() {
    return this.once('diary', () => this.runDiary());
  }

  async runDiary() {
    const d = new Date();
    d.setMonth(d.getMonth() - 1);
    const year = d.getFullYear();
    const month = d.getMonth() + 1;
    for (const user of await this.users('diary')) {
      const entries = [];
      for (const { a, cookie } of liveAccounts(user)) {
        if (a.game !== 'genshin' && a.game !== 'hsr') continue;
        try {
          const diary = await this.record.diary(a, cookie, year, month);
          entries.push({
            game: a.game as THoyoGame,
            nickname: a.nickname,
            uid: a.game_uid,
            lines: diaryLines(a.game, diary),
            rich: diaryRich(a.game, diary),
          });
        } catch {
          /* skipped */
        }
        await sleep(1500);
      }
      const card = diaryCard(entries, `${month}/${year}`);
      if (card) await this.notifier.send(user, 'diary', card);
    }
  }
}

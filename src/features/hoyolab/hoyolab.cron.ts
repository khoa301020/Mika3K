import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Client } from 'discord.js';
import { HoyolabCookieExpiredError, HoyolabService } from './hoyolab.service';
import { HoYoLABConstants } from './hoyolab.constants';
import {
  evaluateReminders,
  IReminderState,
  NOTE_GAMES,
  TNoteGame,
} from './hoyolab-reminder.logic';
import type { IHoYoLABUser, THoyoGame } from './types/hoyolab';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

@Injectable()
export class HoyolabCron {
  private readonly logger = new Logger(HoyolabCron.name);

  constructor(
    private readonly hoyolabService: HoyolabService,
    private readonly client: Client,
  ) {}

  private isSigning = false;
  private isReminding = false;

  /** Discord DM; closed DMs and unknown users are ignored. */
  async dm(userId: string, content: string): Promise<void> {
    try {
      const user = await this.client.users.fetch(userId);
      await user.send({ content });
    } catch (e) {
      this.logger.warn(`Cannot DM ${userId}: ${(e as Error)?.message}`);
    }
  }

  /** DM once per expiry; repeats are suppressed until the cookie is saved again. */
  async notifyCookieExpired(userId: string, hoyoUser: IHoYoLABUser) {
    const remark = hoyoUser.remark ?? '';
    if (!(await this.hoyolabService.markCookieExpired(userId, remark))) return;
    await this.dm(
      userId,
      `🍪 Cookie HoYoLAB **${remark}** đã hết hạn — điểm danh và nhắc nhở cho tài khoản này đang tạm dừng.\n` +
        'Lấy cookie mới trên hoyolab.com rồi lưu lại bằng `/hoyolab save` (cùng remark).',
    );
  }

  @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT, { timeZone: 'Asia/Ho_Chi_Minh' })
  async handleDailySign() {
    if (this.isSigning) return;
    this.isSigning = true;
    try {
      await this.runDailySign();
    } finally {
      this.isSigning = false;
    }
  }

  private async runDailySign() {
    this.logger.log('Executing daily HoYoLAB sign-in...');
    try {
      const users = await this.hoyolabService.getAllUsers();
      for (const user of users) {
        for (const hoyoUser of user.hoyoUsers ?? []) {
          if (hoyoUser.cookieExpiredNotifiedAt) continue;
          // One sign per game per HoYoLAB account; the cookie covers all UIDs.
          const games = new Set(
            (hoyoUser.gameAccounts ?? [])
              .map((a) => a.game as THoyoGame)
              .filter((g) => g && HoYoLABConstants.REDEEM_TARGET[g]),
          );
          for (const game of games) {
            try {
              await this.hoyolabService.dailySign(game, hoyoUser.cookieString);
            } catch (error) {
              if (error instanceof HoyolabCookieExpiredError) {
                await this.notifyCookieExpired(user.userId, hoyoUser);
                break;
              }
              this.logger.error(
                `Failed to sign in ${hoyoUser.remark} (${game}).`,
                error,
              );
            }
            await sleep(5555);
          }
        }
      }
      this.logger.log('Daily HoYoLAB sign-in complete.');
    } catch (e) {
      this.logger.error('Error during HoYoLAB daily sign-in process:', e);
    }
  }

  @Cron(CronExpression.EVERY_30_MINUTES)
  async handleReminders() {
    if (this.isReminding) return;
    this.isReminding = true;
    try {
      await this.runReminders();
    } catch (e) {
      this.logger.error('HoYoLAB reminder run failed', e);
    } finally {
      this.isReminding = false;
    }
  }

  async runReminders() {
    const users = await this.hoyolabService.getAllUsers();
    for (const user of users) {
      const settings = this.hoyolabService.getReminderSettings(user);
      if (!settings.enabled) continue;
      const prevState: Record<string, IReminderState> = {
        ...(user.reminderState ?? {}),
      };
      const nextState = { ...prevState };
      const lines: string[] = [];

      for (const hoyoUser of user.hoyoUsers ?? []) {
        if (hoyoUser.cookieExpiredNotifiedAt) continue;
        for (const account of hoyoUser.gameAccounts ?? []) {
          const game = account.game as TNoteGame;
          if (!NOTE_GAMES.includes(game)) continue;
          const key = `${game}:${account.game_uid}`;
          try {
            const res = await this.hoyolabService.getNote(
              account,
              hoyoUser.cookieString,
            );
            const { alerts, next } = evaluateReminders(
              game,
              res.data,
              settings,
              prevState[key],
            );
            nextState[key] = next;
            if (alerts.length)
              lines.push(
                `**[${game.toUpperCase()}] ${account.nickname}** (${account.game_uid})\n` +
                  alerts.map((a) => `- ${a}`).join('\n'),
              );
          } catch (e) {
            if (e instanceof HoyolabCookieExpiredError) {
              await this.notifyCookieExpired(user.userId, hoyoUser);
              break;
            }
            // Transient API error: keep previous state, try next tick.
          }
          await sleep(1500);
        }
      }

      if (lines.length)
        await this.dm(user.userId, `🔔 **HoYoLAB**\n${lines.join('\n\n')}`);
      if (JSON.stringify(nextState) !== JSON.stringify(prevState))
        await this.hoyolabService.saveReminderState(user.userId, nextState);
    }
  }
}

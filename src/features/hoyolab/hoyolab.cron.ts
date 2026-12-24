import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { HoyolabNotifier, resolveVia } from './hoyolab.notifier';
import { IHoyoCardAccount } from './hoyolab-card';
import {
  buildDailyTaskReminder,
  buildRedeemSummary,
  classifyRedeemRetcode,
  dailyTaskStatus,
  IDailyTaskItem,
  IRedeemAccountReport,
  isTransientRedeem,
  pendingCodes,
  staminaCard,
} from './hoyolab-messages';
import { HoyolabCookieExpiredError, HoyolabService } from './hoyolab.service';
import { HoYoLABConstants } from './hoyolab.constants';
import {
  dailyRemindServers,
  HOYO_SERVERS,
  serverOf,
  THoyoServer,
} from './hoyolab-server';
import {
  evaluateReminders,
  isCookieExpiredRetcode,
  isRedeemLoginRetcode,
  IReminderState,
  NOTE_GAMES,
  TNoteGame,
} from './hoyolab-reminder.logic';
import type { IHoYoLABUser, THoyoGame } from './types/hoyolab';
import { revalidateDue } from './hoyolab-reminder.logic';
import type { HoyolabDocument } from './hoyolab.schema';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

@Injectable()
export class HoyolabCron {
  private readonly logger = new Logger(HoyolabCron.name);

  constructor(
    private readonly hoyolabService: HoyolabService,
    private readonly notifier: HoyolabNotifier,
  ) {}

  private isSigning = false;
  private isReminding = false;
  private isAutoRedeeming = false;
  private isDailyChecking = false;
  /** Last re-login attempt per expired HoYoLAB login (userId:remark). */
  private readonly lastRevalidate = new Map<string, number>();

  /** DM once per expiry; repeats are suppressed until the cookie is saved again. */
  async notifyCookieExpired(user: HoyolabDocument, hoyoUser: IHoYoLABUser) {
    const remark = hoyoUser.remark ?? '';
    if (!(await this.hoyolabService.markCookieExpired(user.userId, remark)))
      return;
    await this.notifier.send(
      user,
      'cookie',
      `🍪 Cookie HoYoLAB **${remark}** đã hết hạn — điểm danh và nhắc nhở cho tài khoản này đang tạm dừng.\n` +
        'Lấy cookie mới trên hoyolab.com rồi lưu lại bằng `/hoyolab save` (cùng remark).',
    );
  }

  async notifyRedeemTokenExpired(
    user: HoyolabDocument,
    hoyoUser: IHoYoLABUser,
  ) {
    const remark = hoyoUser.remark ?? '';
    if (
      !(await this.hoyolabService.markRedeemTokenExpired(user.userId, remark))
    )
      return;
    await this.notifier.send(
      user,
      'cookie',
      `🎁 Tự nhập code cho **${remark}** đang tạm dừng: HoYoLAB đã làm mới \`cookie_token_v2\` trên trình duyệt nên bản bot đang giữ không dùng để redeem được nữa.
` +
        'Điểm danh và nhắc nhở **vẫn chạy bình thường**. Muốn bật lại tự nhập code, lưu cookie mới bằng `/hoyolab save` (cùng remark).',
    );
  }

  /**
   * Accounts flagged as expired get re-checked with ltoken; if HoYoLAB says
   * the cookie is fine (false alarm or the user logged back in), resume.
   */
  async revalidateExpiredCookies() {
    const users = await this.hoyolabService.getAllUsers();
    for (const user of users)
      for (const hoyoUser of user.hoyoUsers ?? []) {
        if (!hoyoUser.cookieExpiredNotifiedAt) continue;
        // Back off: re-logging in every 30 min looks like abuse.
        const key = `${user.userId}:${hoyoUser.remark}`;
        if (
          !revalidateDue(
            hoyoUser.cookieExpiredNotifiedAt,
            this.lastRevalidate.get(key),
          )
        )
          continue;
        this.lastRevalidate.set(key, Date.now());
        // Dead ltoken but stoken available: refreshFromStoken also clears the flag.
        if (await this.hoyolabService.refreshFromStoken(user.userId, hoyoUser))
          continue;
        if (
          (await this.hoyolabService.ltokenAlive(hoyoUser.cookieString)) ===
          true
        ) {
          await this.hoyolabService.clearCookieExpired(
            user.userId,
            hoyoUser.remark ?? '',
          );
          this.logger.log(
            `Cookie ${user.userId}/${hoyoUser.remark} is alive again, resumed.`,
          );
        }
        await sleep(1500);
      }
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
          await this.hoyolabService.keepLtokenAlive(user.userId, hoyoUser);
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
                await this.notifyCookieExpired(user, hoyoUser);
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
    await this.revalidateExpiredCookies();
    const users = await this.hoyolabService.getAllUsers();
    for (const user of users) {
      const settings = this.hoyolabService.getReminderSettings(user);
      if (!settings.enabled || resolveVia(user, 'stamina') === 'none') continue;
      const prevState: Record<string, IReminderState> = {
        ...(user.reminderState ?? {}),
      };
      const nextState = { ...prevState };
      const entries: Array<IHoyoCardAccount & { game: THoyoGame }> = [];

      for (const hoyoUser of user.hoyoUsers ?? []) {
        if (hoyoUser.cookieExpiredNotifiedAt) continue;
        for (const account of hoyoUser.gameAccounts ?? []) {
          const game = account.game as TNoteGame;
          if (!NOTE_GAMES.includes(game)) continue;
          const key = `${game}:${account.game_uid}`;
          // Nothing can trigger before checkAt: skip the request.
          if ((prevState[key]?.checkAt ?? 0) > Date.now() / 1000) continue;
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
              entries.push({
                game,
                nickname: account.nickname,
                uid: account.game_uid,
                lines: alerts,
              });
          } catch (e) {
            if (e instanceof HoyolabCookieExpiredError) {
              await this.notifyCookieExpired(user, hoyoUser);
              break;
            }
            // Transient API error: keep previous state, try next tick.
          }
          await sleep(1500);
        }
      }

      if (entries.length)
        await this.notifier.send(user, 'stamina', staminaCard(entries));
      if (JSON.stringify(nextState) !== JSON.stringify(prevState))
        await this.hoyolabService.saveReminderState(user.userId, nextState);
    }
  }

  // ─── Auto-redeem ─────────────────────────────────────────────

  @Cron('0 17 * * * *')
  async handleAutoRedeem() {
    if (this.isAutoRedeeming) return;
    this.isAutoRedeeming = true;
    try {
      await this.runAutoRedeem();
    } catch (e) {
      this.logger.error('HoYoLAB auto-redeem failed', e);
    } finally {
      this.isAutoRedeeming = false;
    }
  }

  async runAutoRedeem() {
    const games: THoyoGame[] = ['genshin', 'hsr', 'zzz'];
    const active = new Map<
      THoyoGame,
      Array<{ code: string; rewards?: string }>
    >();
    for (const g of games)
      active.set(g, await this.hoyolabService.fetchActiveCodes(g));
    if (![...active.values()].some((l) => l.length)) return;

    const users = await this.hoyolabService.getAllUsers();
    for (const user of users) {
      const settings = this.hoyolabService.getReminderSettings(user);
      if (settings.autoRedeem === false) continue;
      const reports: IRedeemAccountReport[] = [];

      for (const hoyoUser of user.hoyoUsers ?? []) {
        if (hoyoUser.cookieExpiredNotifiedAt) continue;
        if (hoyoUser.redeemTokenExpiredAt) {
          // App-login accounts can mint a new cookie_token; others wait for /hoyolab save.
          if (
            !(await this.hoyolabService.refreshFromStoken(
              user.userId,
              hoyoUser,
            ))
          )
            continue;
        }
        let expired = false;
        let redeemLogin = false;
        for (const account of hoyoUser.gameAccounts ?? []) {
          const game = account.game as THoyoGame;
          const codes = active.get(game);
          if (!codes?.length) continue;
          const key = `${game}:${account.game_uid}`;
          const todo = pendingCodes(codes, user.redeemedCodes?.[key]);
          if (!todo.length) continue;

          const report: IRedeemAccountReport = {
            game,
            nickname: account.nickname,
            uid: account.game_uid,
            lines: [],
          };
          const final: string[] = [];
          for (const c of todo) {
            let res = await this.hoyolabService.redeemOne(
              account,
              hoyoUser.cookieString,
              c.code,
            );
            await sleep(5555);
            if (
              isRedeemLoginRetcode(res.retcode) &&
              (await this.hoyolabService.refreshFromStoken(
                user.userId,
                hoyoUser,
              ))
            ) {
              res = await this.hoyolabService.redeemOne(
                account,
                hoyoUser.cookieString,
                c.code,
              );
              await sleep(5555);
            }
            if (isCookieExpiredRetcode(res.retcode)) {
              expired = true;
              break;
            }
            if (isRedeemLoginRetcode(res.retcode)) {
              redeemLogin = true;
              break;
            }
            if (!isTransientRedeem(res.retcode)) final.push(c.code);
            report.lines.push({
              code: c.code,
              outcome: isTransientRedeem(res.retcode)
                ? 'used' // retried next run, not worth a message yet
                : classifyRedeemRetcode(res.retcode),
              rewards: c.rewards,
              message: res.message,
            });
          }
          await this.hoyolabService.addTriedCodes(user.userId, key, final);
          reports.push(report);
          if (expired || redeemLogin) break;
        }
        if (expired) await this.notifyCookieExpired(user, hoyoUser);
        else if (redeemLogin)
          await this.notifyRedeemTokenExpired(user, hoyoUser);
      }

      const card = buildRedeemSummary(reports);
      if (card) await this.notifier.send(user, 'redeem', card);
    }
  }

  // ─── Daily tasks ─────────────────────────────────────────────

  /** 3 hours and 30 minutes before each server's own daily reset. */
  @Cron(CronExpression.EVERY_30_MINUTES)
  async handleDailyTasksTick() {
    const servers = dailyRemindServers(new Date());
    if (servers.length) await this.handleDailyTasks(servers);
  }

  /** Notes are read on every run, so finished accounts are left out. */
  async handleDailyTasks(servers: THoyoServer[] = HOYO_SERVERS) {
    if (this.isDailyChecking) return;
    this.isDailyChecking = true;
    try {
      await this.runDailyTasks(servers);
    } catch (e) {
      this.logger.error('HoYoLAB daily-task reminder failed', e);
    } finally {
      this.isDailyChecking = false;
    }
  }

  async runDailyTasks(servers: THoyoServer[] = HOYO_SERVERS) {
    const users = await this.hoyolabService.getAllUsers();
    for (const user of users) {
      const settings = this.hoyolabService.getReminderSettings(user);
      if (
        !settings.enabled ||
        settings.dailyTasks === false ||
        resolveVia(user, 'dailyTasks') === 'none'
      )
        continue;
      const items: IDailyTaskItem[] = [];
      for (const hoyoUser of user.hoyoUsers ?? []) {
        if (hoyoUser.cookieExpiredNotifiedAt) continue;
        for (const account of hoyoUser.gameAccounts ?? []) {
          const game = account.game as TNoteGame;
          if (!NOTE_GAMES.includes(game)) continue;
          const server = serverOf(account.region);
          if (!servers.includes(server)) continue;
          try {
            const res = await this.hoyolabService.getNote(
              account,
              hoyoUser.cookieString,
            );
            const status = dailyTaskStatus(game, res.data);
            if (status)
              items.push({
                game,
                nickname: account.nickname,
                uid: account.game_uid,
                status,
                server,
              });
          } catch (e) {
            if (e instanceof HoyolabCookieExpiredError) {
              await this.notifyCookieExpired(user, hoyoUser);
              break;
            }
          }
          await sleep(1500);
        }
      }
      const card = buildDailyTaskReminder(items);
      if (card) await this.notifier.send(user, 'dailyTasks', card);
    }
  }
}

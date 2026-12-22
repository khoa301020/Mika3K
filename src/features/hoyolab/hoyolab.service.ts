import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AppHttpService } from '../../shared/http';
import { AppCacheService } from '../../shared/cache';
import { Hoyolab, HoyolabDocument } from './hoyolab.schema';
import type { THoyoNotifyKind, THoyolabNotifyVia } from './hoyolab.notifier';
import { HoYoLABConstants } from './hoyolab.constants';
import type {
  IHoYoLABUser,
  IHoYoLABGameAccount,
  THoyoGame,
  IRedeemResult,
} from './types/hoyolab';
import * as crypto from 'crypto';
import { HoyolabAuthService, patchCookie } from './hoyolab-auth.service';
import {
  decryptCookie,
  encryptCookie,
  isEncryptedCookie,
} from './utils/cookie-crypto';
import {
  DEFAULT_REMINDER_SETTINGS,
  IReminderSettings,
  IReminderState,
  isCookieExpiredRetcode,
} from './hoyolab-reminder.logic';

/** HoYoLAB answered with a retcode meaning the cookie is dead. */
export class HoyolabCookieExpiredError extends Error {
  constructor(public readonly retcode: number) {
    super(`HoYoLAB cookie expired (retcode ${retcode})`);
  }
}

/** Game accounts that already belong to another Discord user. */
export class HoyolabAccountTakenError extends Error {
  constructor(public readonly accounts: IHoYoLABGameAccount[]) {
    super(`Taken: ${accounts.map(gameAccountKey).join(', ')}`);
  }
}

/** A game account is identified by game + UID: UIDs repeat across games. */
export const gameAccountKey = (
  a: Pick<IHoYoLABGameAccount, 'game_biz' | 'game_uid'>,
): string => `${a.game_biz}:${a.game_uid}`;

/**
 * Unique indexes left in the DB by the v1 schema. They wrongly make a remark,
 * and a UID regardless of game, unique across all Discord users.
 */
const LEGACY_UNIQUE_KEYS = [
  'hoyoUsers.remark',
  'hoyoUsers.gameAccounts.game_uid',
];

@Injectable()
export class HoyolabService implements OnModuleInit {
  private readonly logger = new Logger(HoyolabService.name);

  constructor(
    @InjectModel(Hoyolab.name)
    private readonly hoyolabModel: Model<HoyolabDocument>,
    private readonly httpService: AppHttpService,
    private readonly cacheService: AppCacheService,
    private readonly auth: HoyolabAuthService,
  ) {}

  /**
   * Mint a fresh cookie_token_v2 (and ltoken_v2) from the stored stoken and
   * save it. Returns the new plain cookie, or null without stoken / on error.
   */
  async refreshFromStoken(
    userId: string,
    hoyoUser: IHoYoLABUser,
  ): Promise<string | null> {
    if (!hoyoUser.stoken || !hoyoUser.mid) return null;
    try {
      const tokens = await this.auth.tokensByStoken(
        hoyoUser.stoken,
        hoyoUser.mid,
      );
      if (!tokens.cookieToken) return null;
      const cookie = patchCookie(hoyoUser.cookieString, {
        cookie_token_v2: tokens.cookieToken,
        ltoken_v2: tokens.ltoken,
      });
      await this.hoyolabModel.updateOne(
        { userId, 'hoyoUsers.remark': hoyoUser.remark },
        {
          $set: {
            'hoyoUsers.$.cookieString': encryptCookie(cookie),
            'hoyoUsers.$.redeemTokenExpiredAt': null,
            'hoyoUsers.$.cookieExpiredNotifiedAt': null,
          },
        },
      );
      hoyoUser.cookieString = cookie;
      hoyoUser.redeemTokenExpiredAt = null;
      return cookie;
    } catch (e) {
      this.logger.warn(
        `stoken refresh ${userId}/${hoyoUser.remark}: ${(e as Error)?.message}`,
      );
      return null;
    }
  }

  /**
   * Keep ltoken_v2 alive like the website does: verifyLToken answers with a
   * renewed ltoken in Set-Cookie. Saved only when it changes.
   */
  async keepLtokenAlive(userId: string, hoyoUser: IHoYoLABUser): Promise<void> {
    try {
      const res = await this.httpService.post(
        'https://passport-api-sg.hoyolab.com/account/ma-passport/token/verifyLToken',
        {},
        {
          headers: {
            cookie: hoyoUser.cookieString,
            'x-rpc-app_id': 'c9oqaq3s3gu8',
            'x-rpc-client_type': '4',
            origin: 'https://www.hoyolab.com',
            referer: 'https://www.hoyolab.com/',
          },
          validateStatus: () => true,
        },
      );
      if (res.data?.retcode !== 0) return;
      const set = ([] as string[]).concat(res.headers?.['set-cookie'] ?? []);
      const fresh = set
        .map((c) => /^ltoken_v2=([^;]+)/.exec(c)?.[1])
        .find(Boolean);
      if (!fresh || hoyoUser.cookieString.includes(`ltoken_v2=${fresh}`))
        return;
      const cookie = patchCookie(hoyoUser.cookieString, { ltoken_v2: fresh });
      await this.hoyolabModel.updateOne(
        { userId, 'hoyoUsers.remark': hoyoUser.remark },
        { $set: { 'hoyoUsers.$.cookieString': encryptCookie(cookie) } },
      );
      hoyoUser.cookieString = cookie;
    } catch {
      // Best effort.
    }
  }

  async onModuleInit(): Promise<void> {
    await this.dropLegacyIndexes();
    await this.encryptRawCookies();
  }

  private async dropLegacyIndexes(): Promise<void> {
    try {
      const indexes = await this.hoyolabModel.collection.indexes();
      for (const { name, key, unique } of indexes) {
        const fields = Object.keys(key);
        if (
          !name ||
          !unique ||
          fields.length !== 1 ||
          !LEGACY_UNIQUE_KEYS.includes(fields[0])
        )
          continue;
        await this.hoyolabModel.collection.dropIndex(name);
        this.logger.log(`Dropped legacy HoYoLAB index ${name}.`);
      }
    } catch (e) {
      // 26 = NamespaceNotFound: fresh DB, nothing to drop.
      if ((e as { code?: number }).code === 26) return;
      this.logger.error('Dropping legacy HoYoLAB indexes failed', e);
    }
  }

  /** Encrypt cookies still stored raw by older versions. Idempotent. */
  private async encryptRawCookies(): Promise<void> {
    try {
      const docs = await this.hoyolabModel
        .find({ 'hoyoUsers.cookieString': { $not: /^enc:v1:/ } })
        .lean();
      for (const doc of docs) {
        const hoyoUsers = doc.hoyoUsers.map((u) => ({
          ...u,
          cookieString: encryptCookie(u.cookieString),
        }));
        await this.hoyolabModel.updateOne({ _id: doc._id }, { hoyoUsers });
      }
      if (docs.length)
        this.logger.log(`Encrypted HoYoLAB cookies of ${docs.length} users.`);
    } catch (e) {
      this.logger.error('HoYoLAB cookie encryption migration failed', e);
    }
  }

  /** Replace stored cookies with plain text for in-process use only. */
  private decryptDoc<T extends HoyolabDocument | null>(doc: T): T {
    if (!doc?.hoyoUsers) return doc;
    for (const u of doc.hoyoUsers) {
      if (u.stoken && isEncryptedCookie(u.stoken)) {
        try {
          u.stoken = decryptCookie(u.stoken);
        } catch {
          u.stoken = null;
        }
      }
      if (!isEncryptedCookie(u.cookieString)) continue;
      try {
        u.cookieString = decryptCookie(u.cookieString);
      } catch {
        // Wrong key: leave it unusable so the request fails as "expired".
        this.logger.warn(`Cannot decrypt cookie of ${doc.userId}/${u.remark}`);
        u.cookieString = '';
      }
    }
    return doc;
  }

  private generateDS(): string {
    // Ported from v1 `generateDS`
    const salt = '6s25p5ox5y14umn1p61aqyyvbvvl3lrt';
    const t = Math.floor(Date.now() / 1000);
    const r = crypto.randomBytes(3).toString('hex').toLowerCase();
    const hash = crypto
      .createHash('md5')
      .update(`salt=${salt}&t=${t}&r=${r}`)
      .digest('hex');
    return `${t},${r},${hash}`;
  }

  /** Which of these game accounts another Discord user has linked. */
  private async takenByOthers(
    userId: string,
    accounts: IHoYoLABGameAccount[],
  ): Promise<IHoYoLABGameAccount[]> {
    if (!accounts.length) return [];
    const others = await this.hoyolabModel
      .find({
        userId: { $ne: userId },
        'hoyoUsers.gameAccounts.game_uid': {
          $in: accounts.map((a) => a.game_uid),
        },
      })
      .lean();
    const taken = new Set(
      others.flatMap((u) =>
        u.hoyoUsers.flatMap((h) => (h.gameAccounts ?? []).map(gameAccountKey)),
      ),
    );
    return accounts.filter((a) => taken.has(gameAccountKey(a)));
  }

  /**
   * Several Discord users may save the same HoYoLAB login, but each game
   * account belongs to one of them: throws HoyolabAccountTakenError.
   */
  async saveCredentials(
    userId: string,
    remark: string,
    cookie: string,
    selectedAccounts: Array<IHoYoLABGameAccount>,
    app?: { stoken: string; mid: string },
  ): Promise<HoyolabDocument> {
    const taken = await this.takenByOthers(userId, selectedAccounts);
    if (taken.length) throw new HoyolabAccountTakenError(taken);

    const hoyoUser: IHoYoLABUser = {
      remark,
      cookieString: encryptCookie(cookie),
      stoken: app ? encryptCookie(app.stoken) : null,
      mid: app?.mid ?? null,
      cookieExpiredNotifiedAt: null,
      redeemTokenExpiredAt: null,
      gameAccounts: selectedAccounts.map((account) =>
        Object.assign(account, {
          game: Object.entries(HoYoLABConstants.REDEEM_TARGET).find(
            ([, value]: [string, any]) =>
              value.prefix === account.game_biz.split('_')[0],
          )?.[0] as THoyoGame,
        }),
      ),
    };

    const user = await this.hoyolabModel.findOne({ userId });
    if (!user) {
      return await this.hoyolabModel.create({
        userId,
        hoyoUsers: [hoyoUser],
      });
    }

    // Attempt to update existing remark
    const updatedUser = await this.hoyolabModel.findOneAndUpdate(
      { userId, 'hoyoUsers.remark': remark },
      { $set: { 'hoyoUsers.$': hoyoUser } },
      { returnDocument: 'after' },
    );

    if (updatedUser) return updatedUser as HoyolabDocument;

    // If remark didn't exist, push new
    return (await this.hoyolabModel.findOneAndUpdate(
      { userId },
      { $push: { hoyoUsers: hoyoUser } },
      { returnDocument: 'after' },
    )) as HoyolabDocument;
  }

  async getUserInfo(userId: string): Promise<HoyolabDocument | null> {
    return this.decryptDoc(
      (await this.hoyolabModel.findOne({ userId }).lean()) as HoyolabDocument,
    );
  }

  /** Every user, cookies decrypted. */
  async getAllUsers(): Promise<Array<HoyolabDocument>> {
    const docs = (await this.hoyolabModel.find().lean()) as HoyolabDocument[];
    return docs.map((d) => this.decryptDoc(d));
  }

  getReminderSettings(doc: { reminders?: IReminderSettings }) {
    return {
      ...DEFAULT_REMINDER_SETTINGS,
      ...(doc.reminders ?? {}),
      thresholds: { ...(doc.reminders?.thresholds ?? {}) },
    } as IReminderSettings;
  }

  async updateReminderSettings(
    userId: string,
    patch: (current: IReminderSettings) => IReminderSettings,
  ): Promise<IReminderSettings | null> {
    const doc = await this.hoyolabModel.findOne({ userId }).lean();
    if (!doc) return null;
    const next = patch(this.getReminderSettings(doc));
    // New thresholds change when notes are worth reading: drop checkAt.
    const reminderState = Object.fromEntries(
      Object.entries(doc.reminderState ?? {}).map(([k, v]) => [
        k,
        { ...v, checkAt: undefined },
      ]),
    );
    await this.hoyolabModel.updateOne(
      { userId },
      { reminders: next, reminderState },
    );
    return next;
  }

  async getUserByTelegram(telegramId: string): Promise<HoyolabDocument | null> {
    // decryptDoc: cookies are stored encrypted, like getUserInfo.
    return this.decryptDoc(
      (await this.hoyolabModel
        .findOne({ telegramId })
        .lean()) as HoyolabDocument,
    );
  }

  async linkTelegram(userId: string, telegramId: string): Promise<void> {
    await this.hoyolabModel.updateOne({ userId }, { telegramId });
  }

  /** kind 'all' sets the default and clears per-kind overrides. */
  async setNotifyRoute(
    userId: string,
    kind: THoyoNotifyKind | 'all',
    via: THoyolabNotifyVia,
  ): Promise<HoyolabDocument | null> {
    const update =
      kind === 'all'
        ? { $set: { notifyVia: via }, $unset: { notifyChannels: 1 } }
        : { $set: { [`notifyChannels.${kind}`]: via } };
    return (await this.hoyolabModel
      .findOneAndUpdate({ userId }, update, { returnDocument: 'after' })
      .lean()) as HoyolabDocument | null;
  }

  async unlinkTelegram(userId: string): Promise<void> {
    await this.hoyolabModel.updateOne(
      { userId },
      { telegramId: null, notifyVia: 'discord' },
    );
  }

  async saveEndgameNotified(
    userId: string,
    sent: Record<string, number>,
  ): Promise<void> {
    await this.hoyolabModel.updateOne({ userId }, { endgameNotified: sent });
  }

  async saveReminderState(
    userId: string,
    state: Record<string, IReminderState>,
  ): Promise<void> {
    await this.hoyolabModel.updateOne({ userId }, { reminderState: state });
  }

  /**
   * Remember that the owner was told this cookie expired. Returns false if
   * they were already told (so the caller does not DM again).
   */
  async markCookieExpired(userId: string, remark: string): Promise<boolean> {
    const res = await this.hoyolabModel.updateOne(
      {
        userId,
        hoyoUsers: {
          $elemMatch: { remark, cookieExpiredNotifiedAt: { $in: [null] } },
        },
      },
      { $set: { 'hoyoUsers.$.cookieExpiredNotifiedAt': new Date() } },
    );
    return res.modifiedCount > 0;
  }

  /** Like markCookieExpired, for the redeem-only cookie_token. */
  async markRedeemTokenExpired(
    userId: string,
    remark: string,
  ): Promise<boolean> {
    const res = await this.hoyolabModel.updateOne(
      {
        userId,
        hoyoUsers: {
          $elemMatch: { remark, redeemTokenExpiredAt: { $in: [null] } },
        },
      },
      { $set: { 'hoyoUsers.$.redeemTokenExpiredAt': new Date() } },
    );
    return res.modifiedCount > 0;
  }

  /** Is the ltoken half of this cookie alive? (retcode 0 = yes) */
  async ltokenAlive(cookie: string): Promise<boolean | null> {
    if (!cookie) return false;
    try {
      const res = await this.httpService.get(
        HoYoLABConstants.HOYOLAB_GET_USER,
        { headers: { cookie }, timeout: 15000 },
      );
      const code = res.data?.retcode;
      if (code === 0) return true;
      return isCookieExpiredRetcode(code) ? false : null;
    } catch {
      return null; // network: unknown
    }
  }

  async clearCookieExpired(userId: string, remark: string): Promise<void> {
    await this.hoyolabModel.updateOne(
      { userId, 'hoyoUsers.remark': remark },
      { $set: { 'hoyoUsers.$.cookieExpiredNotifiedAt': null } },
    );
  }

  /** Daily check-in for one game account. Returns the API body. */
  /** Whether today's check-in is claimed (null if unknown). */
  async signedToday(game: THoyoGame, cookie: string): Promise<boolean | null> {
    const target = HoYoLABConstants.REDEEM_TARGET[game];
    try {
      const res = await this.httpService.get(
        HoYoLABConstants.DAILY_INFO_API(game),
        {
          headers: {
            cookie,
            referer: 'https://act.hoyolab.com/',
            ...(target.signGame ? { 'x-rpc-signgame': target.signGame } : {}),
          },
        },
      );
      const body = res.data ?? {};
      if (isCookieExpiredRetcode(body.retcode))
        throw new HoyolabCookieExpiredError(body.retcode);
      return typeof body.data?.is_sign === 'boolean' ? body.data.is_sign : null;
    } catch (e) {
      if (e instanceof HoyolabCookieExpiredError) throw e;
      return null;
    }
  }

  async dailySign(
    game: THoyoGame,
    cookie: string,
  ): Promise<{ retcode: number; message: string }> {
    const target = HoYoLABConstants.REDEEM_TARGET[game];
    const res = await this.httpService.post(
      HoYoLABConstants.DAILY_CLAIM_API(game),
      { act_id: target.actId },
      {
        headers: {
          cookie,
          referer: 'https://act.hoyolab.com/',
          ...(target.signGame ? { 'x-rpc-signgame': target.signGame } : {}),
        },
      },
    );
    const body = res.data ?? {};
    if (isCookieExpiredRetcode(body.retcode))
      throw new HoyolabCookieExpiredError(body.retcode);
    return { retcode: body.retcode ?? -1, message: body.message ?? '' };
  }

  async getAllOtherUsers(
    userIdToExclude: string,
  ): Promise<Array<HoyolabDocument>> {
    const docs = (await this.hoyolabModel
      .find({ userId: { $ne: userIdToExclude } })
      .lean()) as HoyolabDocument[];
    return docs.map((d) => this.decryptDoc(d));
  }

  async deleteAccount(
    userId: string,
    remark: string,
  ): Promise<HoyolabDocument> {
    const user = await this.hoyolabModel.findOneAndUpdate(
      { userId, 'hoyoUsers.remark': remark },
      { $pull: { hoyoUsers: { remark } } },
      { returnDocument: 'after' },
    );

    if (!user) {
      throw new Error(
        '❌ User or remark not found. Please save the cookie first or use `/hoyolab info` to see info containing remarks.',
      );
    }
    return user as HoyolabDocument;
  }

  async getNote(
    gameAccount: IHoYoLABGameAccount,
    cookie: string,
  ): Promise<any> {
    if (!cookie) throw new HoyolabCookieExpiredError(-100);
    const headers = {
      Accept: 'application/json, text/plain, */*',
      'Content-Type': 'application/json',
      'Accept-Encoding': 'gzip, deflate, br',
      'sec-ch-ua':
        '"Chromium";v="112", "Microsoft Edge";v="112", "Not:A-Brand";v="99"',
      'sec-ch-ua-mobile': '?0',
      'sec-ch-ua-platform': '"Windows"',
      'sec-fetch-dest': 'empty',
      'sec-fetch-mode': 'cors',
      'sec-fetch-site': 'same-site',
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/112.0.0.0 Safari/537.36 Edg/112.0.1722.46',
      'x-rpc-app_version': '1.5.0',
      'x-rpc-client_type': '5',
      'x-rpc-language': HoYoLABConstants.LANGUAGE,
      DS: this.generateDS(),
      Cookie: cookie,
    };

    const url = `${HoYoLABConstants.HOYOLAB_NOTE_API(gameAccount.game!)}?server=${gameAccount.region}&role_id=${
      gameAccount.game_uid
    }`;

    try {
      const response = await this.httpService.get(url, { headers });
      const body = response.data ?? {};
      if (isCookieExpiredRetcode(body.retcode))
        throw new HoyolabCookieExpiredError(body.retcode);
      if (body.retcode !== 0 || !body.data)
        throw new Error(`Note API retcode ${body.retcode}: ${body.message}`);
      // Callers read `res.data` as the note itself.
      return { data: body.data };
    } catch (e) {
      if (e instanceof HoyolabCookieExpiredError) throw e;
      this.logger.error(`Error fetching note for ${gameAccount.nickname}:`, e);
      throw e;
    }
  }

  async redeemCode(
    user: HoyolabDocument,
    target: THoyoGame,
    code: string,
    onProgress?: (
      account: IHoYoLABGameAccount,
      result: { code: number; message: string },
    ) => void | Promise<void>,
  ): Promise<Array<IRedeemResult>> {
    if (!user || !user.hoyoUsers?.length)
      throw new Error('❌ Account data not found.');
    const result: Array<IRedeemResult> = [];

    // Callers like the redeem gateway pass raw Mongo docs: decrypt here too.
    user = this.decryptDoc(user);
    for (const hoyoUser of user.hoyoUsers) {
      const redeemAccounts: Array<IHoYoLABGameAccount> =
        hoyoUser.gameAccounts.filter((account: any) => account.game === target);
      if (redeemAccounts.length === 0) continue;

      result.push({
        remark: hoyoUser.remark!,
        accounts: [],
      });

      for (const account of redeemAccounts) {
        let { retcode: resultCode, message: resultMessage } =
          await this.redeemOne(account, hoyoUser.cookieString, code);
        if (
          resultCode === -1071 &&
          (await this.refreshFromStoken(user.userId, hoyoUser))
        )
          ({ retcode: resultCode, message: resultMessage } =
            await this.redeemOne(account, hoyoUser.cookieString, code));

        result[result.length - 1].accounts.push({
          nickname: account.nickname,
          uid: account.game_uid,
          code: resultCode,
          message: resultMessage,
        });

        if (onProgress) {
          await onProgress(account, {
            code: resultCode,
            message: resultMessage,
          });
        }

        // Wait to prevent rate limits
        await new Promise((r) => setTimeout(r, 5555));
      }
    }

    return result;
  }

  /** One code for one game account. Never throws: HTTP errors are -1. */
  async redeemOne(
    account: IHoYoLABGameAccount,
    cookie: string,
    code: string,
  ): Promise<{ retcode: number; message: string }> {
    const target = account.game as THoyoGame;
    const params = {
      t: Date.now().toString(),
      uid: account.game_uid,
      region: account.region,
      lang: 'en',
      cdkey: code,
      game_biz: account.game_biz,
      sLangKey: 'en-us',
    };
    try {
      const res =
        target === 'zzz'
          ? await this.httpService.post(
              HoYoLABConstants.REDEEM_CODE_API[target],
              params,
              {
                headers: {
                  cookie,
                  referer: 'https://zenless.hoyoverse.com/',
                  origin: 'https://zenless.hoyoverse.com',
                },
              },
            )
          : await this.httpService.get(
              `${HoYoLABConstants.REDEEM_CODE_API[target]}?${new URLSearchParams(params).toString()}`,
              { headers: { cookie } },
            );
      return {
        retcode: res.data?.retcode ?? -1,
        message: res.data?.message ?? 'Unknown',
      };
    } catch {
      return { retcode: -1, message: 'HTTP Error' };
    }
  }

  /**
   * Codes that still work, from seriaati/hoyo-codes (the source hoyo-buddy
   * uses). Empty on any failure: auto-redeem just skips that run.
   */
  async fetchActiveCodes(
    game: THoyoGame,
  ): Promise<Array<{ code: string; rewards?: string }>> {
    const key = HOYO_CODES_GAME[game];
    if (!key) return [];
    try {
      const res = await this.httpService.get(
        `https://hoyo-codes.seria.moe/codes?game=${key}`,
        { timeout: 15000 },
      );
      const list: any[] = res.data?.codes ?? [];
      return list
        .filter((c) => c?.code && (c.status ?? 'OK') === 'OK')
        .map((c) => ({ code: String(c.code).trim(), rewards: c.rewards }));
    } catch (e) {
      this.logger.warn(`hoyo-codes ${key}: ${(e as Error)?.message}`);
      return [];
    }
  }

  /** Remember codes that reached a final answer for one account. */
  async addTriedCodes(
    userId: string,
    accountKey: string,
    codes: string[],
  ): Promise<void> {
    if (!codes.length) return;
    await this.hoyolabModel.updateOne(
      { userId },
      { $addToSet: { [`redeemedCodes.${accountKey}`]: { $each: codes } } },
    );
  }
}

const HOYO_CODES_GAME: Partial<Record<THoyoGame, string>> = {
  genshin: 'genshin',
  hsr: 'hkrpg',
  zzz: 'nap',
};

import { Injectable, Logger } from '@nestjs/common';
import { HoyolabCookieExpiredError, HoyolabService } from './hoyolab.service';
import { HoyolabRecordService } from './hoyolab-record.service';
import {
  bannerLines,
  HoyolabAuthkeyTokenError,
  HoyolabPullsService,
  TPullsGame,
  IBannerStats,
} from './hoyolab-pulls.service';
import { IPullsView, PULLS_FOOTER, pullsRich } from './hoyolab-pulls.view';
import { GAME_STYLE, groupByGame } from './hoyolab-card';
import { HsrRelicSets } from './hoyolab-relic-sets.service';
import { HsrScoringWeights } from './hoyolab-hsr-weights.service';
import { dailyTaskStatus } from './hoyolab-messages';
import {
  diaryCard,
  diaryLines,
  endgameCard,
  endgameLines,
  genshinEndgame,
  hsrEndgame,
  IEndgameMode,
  IStatusInput,
  statusCard,
  statusLines,
  statusRich,
  statusSections,
  statusPending,
  statusOverviewLine,
  weeklyItems,
} from './hoyolab-extras.messages';
import {
  genshinDetail,
  genshinRoster,
  hsrDetail,
  hsrRoster,
  IDetail,
  IRosterEntry,
} from './hoyolab-characters.view';
import type { IHoyoCard } from './hoyolab-card';
import {
  buildValue,
  hsrBuildRating,
  weightsFromRecommend,
} from './hoyolab-relic-score';
import type { HoyolabDocument } from './hoyolab.schema';
import type { IHoYoLABGameAccount, THoyoGame } from './types/hoyolab';
import type { TNoteGame } from './hoyolab-reminder.logic';

const NOTE_GAMES = ['genshin', 'hsr', 'zzz'];
const STATUS_TITLE = '📊 Tình trạng hiện tại';

/** Notice lines: remarks with a dead cookie, then what to do. */
export const cookieInvalidNotice = (remarks: string[]) => [
  `⚠️ ${remarks.join(', ')}`,
  'Cookie không còn hợp lệ, dùng `/hoyolab login` hoặc `/hoyolab save` để cập nhật.',
];

export type TAccount = IHoYoLABGameAccount & { cookie: string };
export type TRosterGame = 'genshin' | 'hsr';

export const failText = (e: unknown) =>
  e instanceof HoyolabCookieExpiredError
    ? '❌ Cookie HoYoLAB đã hết hạn. Dùng `/hoyolab login` hoặc `/hoyolab save` để cập nhật.'
    : '❌ HoYoLAB không trả dữ liệu, thử lại sau. (Có thể cần bật hiển thị Battle Chronicle trên HoYoLAB.)';

/**
 * Live HoYoLAB lookups shared by the Discord commands and the Telegram
 * handler: status, endgame, diary and character builds.
 */
@Injectable()
export class HoyolabStatusService {
  private readonly logger = new Logger(HoyolabStatusService.name);

  constructor(
    private readonly hoyolabService: HoyolabService,
    private readonly record: HoyolabRecordService,
    private readonly relicSets: HsrRelicSets,
    private readonly weights: HsrScoringWeights,
    private readonly pullsSvc: HoyolabPullsService,
  ) {}

  /** Accounts of one game with a live cookie, highest level first. */
  accounts(user: HoyolabDocument | null, game: string): TAccount[] {
    return (user?.hoyoUsers ?? [])
      .filter((h) => !h.cookieExpiredNotifiedAt)
      .flatMap((h) =>
        (h.gameAccounts ?? [])
          .filter((a) => a.game === game)
          .map((a) => ({ ...a, cookie: h.cookieString })),
      )
      .sort((a, b) => (b.level ?? 0) - (a.level ?? 0));
  }

  /** Status of every game account; dead cookies go to the notice. */
  async card(user: HoyolabDocument): Promise<IHoyoCard | null> {
    const entries = [];
    const invalid: string[] = [];
    const overview: string[] = [];
    for (const h of user.hoyoUsers ?? []) {
      let expired = !!h.cookieExpiredNotifiedAt;
      for (const a of h.gameAccounts ?? []) {
        if (!a.game || !NOTE_GAMES.includes(a.game)) continue;
        if (!expired)
          try {
            const input = await this.input(a, h.cookieString);
            const daily = (g: THoyoGame, n: any) =>
              dailyTaskStatus(g as TNoteGame, n);
            overview.push(
              statusOverviewLine(
                a.game,
                a.nickname,
                statusPending(
                  input,
                  input.note ? daily(a.game, input.note) : null,
                  input.note ? weeklyItems(a.game, input.note).length : 0,
                ),
              ),
            );
            entries.push({
              game: a.game,
              nickname: a.nickname,
              uid: a.game_uid,
              lines: statusLines(a.game, input, daily),
              rich: statusRich(a.game, input, daily),
              sections: statusSections(a.game, input, daily),
            });
            continue;
          } catch (e) {
            if (!(e instanceof HoyolabCookieExpiredError)) throw e;
            expired = true;
          }
        const r = h.remark || 'HoYoLAB';
        if (!invalid.includes(r)) invalid.push(r);
      }
    }
    const card = statusCard(entries) ?? { title: STATUS_TITLE, games: [] };
    card.overview = overview;
    if (invalid.length) card.notice = cookieInvalidNotice(invalid);
    return card.games.length || card.notice ? card : null;
  }

  /** This season's endgame progress; `error` when nothing could be read. */
  async endgame(user: HoyolabDocument | null) {
    const entries = [];
    let error: unknown;
    for (const game of ['genshin', 'hsr'] as const)
      for (const a of this.accounts(user, game))
        try {
          entries.push({
            game,
            nickname: a.nickname,
            uid: a.game_uid,
            lines: endgameLines(await this.modes(a, a.cookie)),
          });
        } catch (e) {
          error = e;
        }
    const card = endgameCard(entries, false);
    return {
      card,
      error: card
        ? null
        : error
          ? failText(error)
          : '❌ Không có dữ liệu endgame.',
    };
  }

  /** Pity, 50/50 and recent 5★ per banner (Genshin / Star Rail). */
  async pulls(user: HoyolabDocument | null, only?: TPullsGame) {
    const views: IPullsView[] = [];
    const notice: string[] = [];
    let error: unknown;
    for (const game of ['genshin', 'hsr', 'zzz'] as const) {
      if (only && only !== game) continue;
      const accounts = this.accounts(user, game);
      if (!accounts.length)
        notice.push(`Không có tài khoản ${GAME_STYLE[game].name}.`);
      for (const a of accounts)
        try {
          const banners = await this.pullsSvc
            .stats(game, a, a.cookie)
            .catch(async (e) => {
              // Stale cookie_token_v2 only: mint a new one from stoken, retry.
              const h = user?.hoyoUsers?.find(
                (u) => u.cookieString === a.cookie,
              );
              if (!(e instanceof HoyolabAuthkeyTokenError) || !h) throw e;
              const fresh = await this.hoyolabService.refreshFromStoken(
                user!.userId,
                h,
              );
              if (!fresh)
                throw new Error(`cookie_token stale, no stoken (${e.retcode})`);
              return this.pullsSvc.stats(game, a, fresh);
            });
          if (game === 'genshin') await this.giIcons(a, banners);
          views.push({ game, nickname: a.nickname, uid: a.game_uid, banners });
        } catch (e) {
          this.logger.warn(
            `pulls ${game} ${a.game_uid}: ${(e as Error)?.message}`,
          );
          error = e;
        }
    }
    if (!views.length)
      return {
        views,
        card: null,
        notice,
        error: error
          ? failText(error)
          : `❌ ${notice.join(' ') || 'Không có tài khoản game.'}`,
      };
    const card: IHoyoCard = {
      title: '🎲 Lịch sử roll (6 tháng gần nhất)',
      games: groupByGame(
        views.map((v) => ({
          game: v.game,
          nickname: v.nickname,
          uid: v.uid,
          lines: v.banners.length
            ? v.banners.map(bannerLines)
            : ['Chưa có lượt roll nào.'],
          rich: pullsRich(v.banners) + `\n\n<sub>${PULLS_FOOTER}</sub>`,
        })),
      ),
    };
    if (notice.length) card.notice = notice;
    return { views, card, notice, error: null };
  }

  /** Genshin log has no icons: borrow them from the roster (owned only). */
  private async giIcons(a: TAccount, banners: IBannerStats[]) {
    const five = banners.flatMap((b) => b.fiveStars);
    if (!five.length) return;
    try {
      const list: any[] =
        (await this.record.genshinCharacters(a, a.cookie))?.list ?? [];
      const icon = new Map(list.map((c) => [c.name, c.icon]));
      for (const f of five) f.icon ??= icon.get(f.name);
    } catch {
      /* thumbnails are optional */
    }
  }

  /** Income of `month` (this year, or last year for a later month). */
  async diary(user: HoyolabDocument | null, month?: number) {
    const now = new Date();
    const m = month ?? now.getMonth() + 1;
    const year = now.getFullYear() - (m > now.getMonth() + 1 ? 1 : 0);
    const entries = [];
    let error: unknown;
    for (const game of ['genshin', 'hsr'] as const)
      for (const a of this.accounts(user, game))
        try {
          const d = await this.record.diary(a, a.cookie, year, m);
          entries.push({
            game,
            nickname: a.nickname,
            uid: a.game_uid,
            lines: diaryLines(game, d),
          });
        } catch (e) {
          error = e;
        }
    const card = diaryCard(entries, `${m}/${year}`);
    return {
      card,
      error: card
        ? null
        : error
          ? failText(error)
          : '❌ Không có dữ liệu thu nhập.',
    };
  }

  /** Character list; `hsr` carries the builds `detail` needs. */
  async roster(
    a: TAccount,
    game: TRosterGame,
  ): Promise<{ roster: IRosterEntry[]; hsr?: any }> {
    if (game === 'genshin') {
      const roster = genshinRoster(
        await this.record.genshinCharacters(a, a.cookie),
      );
      await this.genshinValues(a, roster).catch(() => undefined);
      return { roster };
    }
    const hsr = await this.record.hsrCharacters(a, a.cookie);
    const roster = hsrRoster(hsr);
    // One at a time: each miss loads a whole fribbels folder into the cache.
    for (const e of roster) {
      await (async () => {
        const c = (hsr?.avatar_list ?? []).find(
          (x: any) => String(x.id) === e.id,
        );
        const rec =
          hsr?.recommend_property?.[e.id]?.recommend_relic_properties ?? [];
        const w =
          (await this.weights.get(e.id).catch(() => null)) ??
          (rec.length ? weightsFromRecommend(rec) : null);
        if (!c || !w) return;
        const r = hsrBuildRating(
          w,
          [...(c.relics ?? []), ...(c.ornaments ?? [])].map((p: any) => [
            p.pos,
            p.main_property?.property_type,
            (p.properties ?? []).map((x: any) => [x.property_type, x.value]),
          ]),
        );
        if (r) Object.assign(e, { rating: r.rating, ratingPct: r.pct });
      })();
    }
    return { roster, hsr };
  }

  /** Fills RV/CV from character/detail, in batches (best effort). */
  private async genshinValues(a: TAccount, roster: IRosterEntry[]) {
    const byId = new Map(roster.map((c) => [c.id, c]));
    const ids = [...byId.keys()];
    for (let i = 0; i < ids.length; i += 20) {
      const data = await this.record.genshinCharacter(
        a,
        a.cookie,
        ids.slice(i, i + 20),
      );
      for (const c of data?.list ?? []) {
        const e = byId.get(String(c.base?.id));
        if (!e) continue;
        Object.assign(
          e,
          buildValue(
            'genshin',
            (c.relics ?? []).map((r: any) =>
              (r.sub_property_list ?? []).map((x: any) => [
                x.property_type,
                x.value,
              ]),
            ),
            c.recommend_relic_property?.recommend_properties
              ?.sub_property_list ?? [],
          ),
        );
      }
    }
  }

  async detail(
    a: TAccount,
    game: TRosterGame,
    id: string,
    hsr?: any,
  ): Promise<IDetail> {
    if (game === 'genshin') {
      const data = await this.record.genshinCharacter(a, a.cookie, id);
      return genshinDetail(data.list[0], data.property_map);
    }
    const c = (hsr?.avatar_list ?? []).find((x: any) => String(x.id) === id);
    if (!c) throw new Error('character not in roster');
    const [sets, weights] = await Promise.all([
      this.relicSets.get(),
      this.weights.get(id),
    ]);
    return hsrDetail(
      c,
      hsr.property_info,
      sets,
      hsr.recommend_property?.[id]?.recommend_relic_properties ?? [],
      weights,
    );
  }

  /** Throws HoyolabCookieExpiredError when the cookie is no longer valid. */
  private async input(
    a: IHoYoLABGameAccount,
    cookie: string,
  ): Promise<IStatusInput> {
    const game = a.game!;
    const soft = <T>(p: Promise<T>) =>
      p.catch((e) => {
        if (e instanceof HoyolabCookieExpiredError) throw e;
        return null;
      });
    const [signed, note, modes] = await Promise.all([
      soft(this.hoyolabService.signedToday(game, cookie)),
      soft(this.hoyolabService.getNote(a, cookie).then((r) => r.data)),
      soft(this.modes(a, cookie)),
    ]);
    return { signed, note, modes: modes ?? [] };
  }

  private async modes(
    a: IHoYoLABGameAccount,
    cookie: string,
  ): Promise<IEndgameMode[]> {
    if (a.game === 'genshin') {
      const d = await this.record.genshinEndgame(a, cookie);
      return genshinEndgame(d.abyss, d.theater, d.stygian);
    }
    if (a.game === 'hsr') {
      const d = await this.record.hsrEndgame(a, cookie);
      return hsrEndgame(d.moc, d.pf, d.as);
    }
    return [];
  }
}

import { Injectable, Logger } from '@nestjs/common';
import { AppHttpService } from '../../shared/http';
import { AppCacheService } from '../../shared/cache';
import { HoyolabCookieExpiredError } from './hoyolab.service';
import { isCookieExpiredRetcode } from './hoyolab-reminder.logic';
import type { IHoYoLABGameAccount } from './types/hoyolab';

/** One 5★ pull, oldest first; `up` is null where 50/50 does not apply. */
export interface IFiveStar {
  name: string;
  pulls: number;
  up: boolean | null;
  icon?: string;
  /** Server time "YYYY-MM-DD HH:mm:ss" (Genshin). */
  time?: string;
  /** Star Rail: start of the banner phase it came from (unix s). */
  phase?: number;
}

export interface IBannerStats {
  label: string;
  /** Pulls counted (Genshin: last 6 months; HSR: last 3 versions). */
  total: number | null;
  pity: number;
  hardPity: number;
  /** Next 5★ on this banner is the rate-up one. */
  guaranteed: boolean;
  fiveStars: IFiveStar[];
}

export type TPullsGame = 'genshin' | 'hsr';

const CACHE_MS = 30 * 60 * 1000;
const PAGE_DELAY_MS = 350;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const GEN_AUTHKEY =
  'https://api-account-os.hoyoverse.com/binding/api/genAuthKeyByCookieToken';
const GI_LOG =
  'https://public-operation-hk4e-sg.hoyoverse.com/gacha_info/api/getGachaLog';
const HSR_API = 'https://sg-act-public-api.hoyolab.com';

/** Genshin standard-pool 5★ characters: losing the 50/50 gives one of these. */
export const GI_STANDARD_5 = [
  'Diluc',
  'Jean',
  'Keqing',
  'Mona',
  'Qiqi',
  'Tighnari',
  'Dehya',
  'Yumemizuki Mizuki',
];

const GI_BANNERS = [
  { type: 301, label: 'Sự kiện nhân vật', hardPity: 90, fiftyFifty: true },
  { type: 302, label: 'Sự kiện vũ khí', hardPity: 80, fiftyFifty: false },
  { type: 500, label: 'Ước nguyện tập lục', hardPity: 90, fiftyFifty: false },
  { type: 200, label: 'Ước nguyện vĩnh viễn', hardPity: 90, fiftyFifty: false },
];

const HSR_BANNERS = [
  { type: 'GachaType_AvatarUp', label: 'Sự kiện nhân vật', hardPity: 90 },
  {
    type: 'GachaType_EquipmentUp',
    label: 'Sự kiện Nón Ánh Sáng',
    hardPity: 80,
  },
];

/**
 * Pull history without an in-game link. Genshin: authkey from the stored
 * cookie_token, then the full 6-month log. Star Rail: HoYoLAB's warp
 * tracker (login/account hands out e_hkrpg_token), which gives pity, 50/50
 * and the 5★ list of the last 12 months.
 */
@Injectable()
export class HoyolabPullsService {
  private readonly logger = new Logger(HoyolabPullsService.name);

  constructor(
    private readonly http: AppHttpService,
    private readonly cache: AppCacheService,
  ) {}

  async stats(
    game: TPullsGame,
    a: IHoYoLABGameAccount,
    cookie: string,
  ): Promise<IBannerStats[]> {
    if (!cookie) throw new HoyolabCookieExpiredError(-100);
    const key = `hoyoPulls:${game}:${a.game_uid}`;
    const hit = await this.cache.get<IBannerStats[]>(key);
    if (hit) return hit;
    const out =
      game === 'genshin'
        ? await this.genshin(a, cookie)
        : await this.hsr(a, cookie);
    await this.cache.set(key, out, CACHE_MS);
    return out;
  }

  private check(j: any, what: string) {
    if (isCookieExpiredRetcode(j?.retcode))
      throw new HoyolabCookieExpiredError(j.retcode);
    if (j?.retcode !== 0) {
      this.logger.warn(`${what} → ${j?.retcode} ${j?.message}`);
      throw new Error(`HoYoLAB ${j?.retcode}: ${j?.message}`);
    }
    return j.data;
  }

  // ── Genshin ─────────────────────────────────────────────────────────────

  private async genshin(a: IHoYoLABGameAccount, cookie: string) {
    const res = await this.http.post(
      GEN_AUTHKEY,
      {
        auth_appid: 'webview_gacha',
        game_biz: a.game_biz,
        game_uid: Number(a.game_uid),
        region: a.region,
      },
      { headers: { Cookie: cookie, 'Content-Type': 'application/json' } },
    );
    const authkey = this.check(res.data, 'genAuthKey')?.authkey;
    if (!authkey) throw new Error('genAuthKey: no authkey');
    const out: IBannerStats[] = [];
    for (const b of GI_BANNERS) {
      const items = await this.genshinLog(authkey, b.type);
      if (!items.length) continue;
      out.push(
        bannerFromLog(
          b.label,
          b.hardPity,
          items.reverse(),
          b.fiftyFifty ? (n) => !GI_STANDARD_5.includes(n) : null,
        ),
      );
    }
    return out;
  }

  /** Every item of one banner type, newest first. */
  private async genshinLog(authkey: string, type: number) {
    const items: Array<{
      id: string;
      name: string;
      rank_type: string;
      time: string;
    }> = [];
    let endId = '0';
    for (let page = 0; page < 200; page++) {
      const url =
        `${GI_LOG}?authkey_ver=1&sign_type=2&lang=vi-vn&size=20&gacha_type=${type}` +
        `&end_id=${endId}&authkey=${encodeURIComponent(authkey)}`;
      const list = this.check((await this.http.get(url)).data, 'getGachaLog')
        ?.list as any[];
      if (!list?.length) break;
      items.push(...list);
      endId = list[list.length - 1].id;
      if (list.length < 20) break;
      await sleep(PAGE_DELAY_MS);
    }
    return items;
  }

  // ── Star Rail ───────────────────────────────────────────────────────────

  private async hsr(a: IHoYoLABGameAccount, cookie: string) {
    const login = await this.http.post(
      `${HSR_API}/common/badge/v1/login/account`,
      {
        game_biz: a.game_biz,
        lang: 'vi-vn',
        region: a.region,
        uid: a.game_uid,
      },
      { headers: { Cookie: cookie, 'Content-Type': 'application/json' } },
    );
    this.check(login.data, 'badge login');
    const token = ((login.headers?.['set-cookie'] as string[]) ?? [])
      .map((s) => s.split(';')[0])
      .find((s) => s.startsWith('e_hkrpg_token='));
    if (!token) throw new Error('badge login: no e_hkrpg_token');
    const headers = { Cookie: `${cookie}; ${token}` };
    const q = `game_biz=${a.game_biz}&region=${a.region}&uid=${a.game_uid}&lang=vi-vn`;
    const get = async (path: string) =>
      this.check(
        (
          await this.http.get(`${HSR_API}/event/rpg_gacha_record/${path}`, {
            headers,
          })
        ).data,
        path.split('?')[0],
      );

    const cards: any[] =
      (await get(`pool_stat?${q}&gacha_type=GachaType_AvatarUp`))?.cards ?? [];
    const out: IBannerStats[] = [];
    for (const b of HSR_BANNERS) {
      await sleep(PAGE_DELAY_MS);
      const list: any[] = [];
      let maxId = '';
      let versionId = '';
      for (let page = 0; page < 10; page++) {
        const d = await get(
          `five_star_list?${q}&gacha_type=${b.type}` +
            (maxId ? `&version_id=${versionId}&max_id=${maxId}` : ''),
        );
        const fresh = (d?.list ?? []).filter(
          (x: any) => !list.some((y) => y.id === x.id),
        );
        list.push(...fresh);
        if (!d?.has_more || !fresh.length || !+d.next_max_id) break;
        maxId = d.next_max_id;
        versionId = d.version_id ?? '';
        await sleep(PAGE_DELAY_MS);
      }
      if (!list.length) continue;
      const pending = list[0]?.item ? 0 : (list[0]?.gacha_count ?? 0);
      const got = list.filter((x) => x.item).reverse();
      const fiveStars: IFiveStar[] = [];
      let lost = false;
      for (const x of got) {
        fiveStars.push({
          name: x.item.name,
          pulls: x.gacha_count,
          icon: x.item.icon,
          phase: Number(String(x.id).slice(0, 10)) || undefined,
          up: lost && x.is_up ? null : !!x.is_up,
        });
        lost = !x.is_up;
      }
      out.push({
        label: b.label,
        total:
          b.type === 'GachaType_AvatarUp'
            ? cards.reduce((s, c) => s + (c.total_count ?? 0), 0)
            : null,
        pity: pending,
        hardPity: b.hardPity,
        guaranteed: lost,
        fiveStars,
      });
    }
    return out;
  }
}

/**
 * Stats from a chronological log. `isUp` decides the 50/50 (null: banner
 * without one). A 5★ right after a loss is a guarantee (`up: null`).
 */
export function bannerFromLog(
  label: string,
  hardPity: number,
  items: Array<{ name: string; rank_type: string; time?: string }>,
  isUp: ((name: string) => boolean) | null,
): IBannerStats {
  const fiveStars: IFiveStar[] = [];
  let since = 0;
  let lost = false;
  for (const it of items) {
    since++;
    if (it.rank_type !== '5') continue;
    const up = isUp ? isUp(it.name) : null;
    fiveStars.push({
      name: it.name,
      pulls: since,
      time: it.time,
      up: isUp && lost && up ? null : up,
    });
    if (isUp) lost = !up;
    since = 0;
  }
  return {
    label,
    total: items.length,
    pity: since,
    hardPity,
    guaranteed: lost,
    fiveStars,
  };
}

/** Wins / losses of real 50/50s (guarantees excluded). */
export function fiftyFifty(b: IBannerStats) {
  const wins = b.fiveStars.filter((f) => f.up === true).length;
  const losses = b.fiveStars.filter((f) => f.up === false).length;
  return { wins, losses };
}

/** 🟢 early · 🟡 before soft pity · 🔴 soft pity or later. */
export function luck(pulls: number, hardPity: number): string {
  const soft = hardPity === 80 ? 63 : 74;
  if (pulls < Math.round(hardPity * 0.55)) return '🟢';
  return pulls < soft ? '🟡' : '🔴';
}

/** "2026-10-02 02:21:28" → "02/10/26 02:21". */
const shortTime = (t?: string) => {
  const m = t?.match(/^\d{2}(\d{2})-(\d{2})-(\d{2}) (\d{2}:\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}` : null;
};

/** Genshin roll time, or the Star Rail banner phase. */
export function rowTime(f: IFiveStar): string | null {
  return (
    shortTime(f.time) ??
    (f.phase
      ? `đợt ${new Date(f.phase * 1000).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' })}`
      : null)
  );
}

/** One 5★: luck dot, pity, name (bold when rate-up), result, date. */
export function fiveStarRow(f: IFiveStar, hardPity: number): string {
  const name = f.up === false ? f.name : `**${f.name}**`;
  const time = rowTime(f);
  return `${luck(f.pulls, hardPity)} \`${String(f.pulls).padStart(2, ' ')}\` ${name}${time ? ` · ${time}` : ''}`;
}

/** Header line pieces shared by Discord and Telegram. */
export function bannerSummary(b: IBannerStats) {
  const { wins, losses } = fiftyFifty(b);
  const avg = b.fiveStars.length
    ? Math.round(
        b.fiveStars.reduce((s, f) => s + f.pulls, 0) / b.fiveStars.length,
      )
    : null;
  return {
    pity:
      `Đang **${b.pity}**/${b.hardPity} pity` +
      (b.guaranteed ? ' · 🎯 Bảo hiểm' : ''),
    stats: [
      wins + losses
        ? `50/50 **${wins}–${losses}** (${Math.round((wins / (wins + losses)) * 100)}%)`
        : null,
      avg ? `TB **${avg}** pity/5★` : null,
    ]
      .filter(Boolean)
      .join(' · '),
  };
}

/** Discord-markdown block for one banner (Telegram converts it). */
export function bannerLines(b: IBannerStats): string {
  const head = `**${b.label}**${b.total != null ? ` · ${b.total} lượt` : ''}`;
  const pity =
    `Đang **${b.pity}**/${b.hardPity} pity` +
    (b.guaranteed ? ' · 🎯 Bảo hiểm' : '');
  const { wins, losses } = fiftyFifty(b);
  const avg = b.fiveStars.length
    ? Math.round(
        b.fiveStars.reduce((s, f) => s + f.pulls, 0) / b.fiveStars.length,
      )
    : null;
  const stats = [
    wins + losses
      ? `50/50 **${wins}–${losses}** (${Math.round((wins / (wins + losses)) * 100)}%)`
      : null,
    avg ? `TB **${avg}** pity/5★` : null,
  ].filter(Boolean);
  const rows = b.fiveStars
    .slice()
    .reverse()
    .map((f) => fiveStarRow(f, b.hardPity));
  return [
    head,
    pity,
    ...(stats.length ? [stats.join(' · ')] : []),
    ...(rows.length ? rows : ['Chưa có 5★']),
  ].join('\n');
}

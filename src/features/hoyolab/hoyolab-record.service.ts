import { Injectable, Logger } from '@nestjs/common';
import * as crypto from 'crypto';
import { AppHttpService } from '../../shared/http';
import { HoYoLABConstants } from './hoyolab.constants';
import { HoyolabCookieExpiredError } from './hoyolab.service';
import { isCookieExpiredRetcode } from './hoyolab-reminder.logic';
import type { IHoYoLABGameAccount } from './types/hoyolab';

const RECORD = `${HoYoLABConstants.BBS_API}/game_record`;
const SALT = '6s25p5ox5y14umn1p61aqyyvbvvl3lrt';

const ds = () => {
  const t = Math.floor(Date.now() / 1000);
  const r = crypto.randomBytes(3).toString('hex');
  const h = crypto
    .createHash('md5')
    .update(`salt=${SALT}&t=${t}&r=${r}`)
    .digest('hex');
  return `${t},${r},${h}`;
};

/**
 * Battle chronicle reads beyond the daily note: endgame seasons, monthly
 * income (diary) and characters. Every call returns HoYoLAB's `data`, throws
 * HoyolabCookieExpiredError on an expired cookie and Error otherwise.
 */
@Injectable()
export class HoyolabRecordService {
  private readonly logger = new Logger(HoyolabRecordService.name);

  constructor(private readonly http: AppHttpService) {}

  private async call(
    url: string,
    cookie: string,
    body?: unknown,
  ): Promise<any> {
    if (!cookie) throw new HoyolabCookieExpiredError(-100);
    const headers = {
      Cookie: cookie,
      DS: ds(),
      'x-rpc-app_version': '1.5.0',
      'x-rpc-client_type': '5',
      'x-rpc-language': HoYoLABConstants.LANGUAGE,
      'Content-Type': 'application/json',
      Referer: HoYoLABConstants.DEFAULT_REFERER,
    };
    const res: any = body
      ? await this.http.post(url, body, { headers })
      : await this.http.get(url, { headers });
    const j = res.data ?? {};
    if (isCookieExpiredRetcode(j.retcode))
      throw new HoyolabCookieExpiredError(j.retcode);
    if (j.retcode !== 0) {
      this.logger.warn(`${url.split('?')[0]} → ${j.retcode} ${j.message}`);
      throw new Error(`HoYoLAB ${j.retcode}: ${j.message}`);
    }
    return j.data;
  }

  private q(a: IHoYoLABGameAccount) {
    return `server=${a.region}&role_id=${a.game_uid}`;
  }

  /** Spiral Abyss, Imaginarium Theater, Stygian Onslaught (current). */
  async genshinEndgame(a: IHoYoLABGameAccount, cookie: string) {
    const q = this.q(a);
    const [abyss, theater, stygian] = await Promise.all([
      this.call(
        `${RECORD}/genshin/api/spiralAbyss?${q}&schedule_type=1`,
        cookie,
      ),
      this.call(
        `${RECORD}/genshin/api/role_combat?${q}&need_detail=true`,
        cookie,
      ).catch(() => null),
      this.call(
        `${RECORD}/genshin/api/hard_challenge?${q}&need_detail=true`,
        cookie,
      ).catch(() => null),
    ]);
    return { abyss, theater, stygian };
  }

  /** Memory of Chaos, Pure Fiction, Apocalyptic Shadow (current). */
  async hsrEndgame(a: IHoYoLABGameAccount, cookie: string) {
    const q = `${this.q(a)}&schedule_type=1&need_all=true`;
    const [moc, pf, as] = await Promise.all([
      this.call(`${RECORD}/hkrpg/api/challenge?${q}`, cookie),
      this.call(
        `${RECORD}/hkrpg/api/challenge_story?${q}&type=story`,
        cookie,
      ).catch(() => null),
      this.call(
        `${RECORD}/hkrpg/api/challenge_boss?${q}&type=boss`,
        cookie,
      ).catch(() => null),
    ]);
    return { moc, pf, as };
  }

  /** Traveler's Diary / Trailblaze Calendar for `month` (1-12 of `year`). */
  async diary(
    a: IHoYoLABGameAccount,
    cookie: string,
    year: number,
    month: number,
  ) {
    const lang = HoYoLABConstants.LANGUAGE;
    if (a.game === 'genshin')
      return this.call(
        `${HoYoLABConstants.HK4E_API}/event/ysledgeros/month_info?uid=${a.game_uid}&region=${a.region}&month=${month}&lang=${lang}`,
        cookie,
      );
    if (a.game === 'hsr')
      return this.call(
        `${HoYoLABConstants.PUBLIC_API}/event/srledger/month_info?uid=${a.game_uid}&region=${a.region}&month=${year}${String(month).padStart(2, '0')}&lang=${lang}`,
        cookie,
      );
    return null;
  }

  /** Genshin roster (character/list). */
  genshinCharacters(a: IHoYoLABGameAccount, cookie: string) {
    return this.call(`${RECORD}/genshin/api/character/list`, cookie, {
      role_id: a.game_uid,
      server: a.region,
    });
  }

  /** Genshin builds of one or more characters (character/detail). */
  genshinCharacter(
    a: IHoYoLABGameAccount,
    cookie: string,
    id: string | string[],
  ) {
    return this.call(`${RECORD}/genshin/api/character/detail`, cookie, {
      role_id: a.game_uid,
      server: a.region,
      character_ids: [id].flat().map(Number),
    });
  }

  /** HSR roster with full builds (avatar/info). */
  hsrCharacters(a: IHoYoLABGameAccount, cookie: string) {
    return this.call(
      `${RECORD}/hkrpg/api/avatar/info?${this.q(a)}&need_wiki=true`,
      cookie,
    );
  }
}

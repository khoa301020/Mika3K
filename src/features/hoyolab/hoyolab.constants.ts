import { THoyoGame } from './types/hoyolab';

export const getEventBaseUrl = (game: THoyoGame) => {
  if (game === 'genshin') {
    return HoYoLABConstants.HK4E_API;
  } else if (game === 'hi3' || game === 'hsr' || game === 'zzz') {
    return HoYoLABConstants.PUBLIC_API;
  }
  return '';
};

export class HoYoLABConstants {
  // The CookieToken variant answers -100 for v2 cookies; ltoken works (genshin.py).
  public static readonly HOYOLAB_GET_USER =
    'https://api-os-takumi.hoyoverse.com/binding/api/getUserGameRolesByLtoken';
  public static readonly REDEEM_TARGET: { [key in THoyoGame]: any } = {
    genshin: {
      name: 'Genshin Impact',
      prefix: 'hk4e',
      actId: 'e202102251931481',
      event: 'sol',
      isRedeemable: true,
      signGame: 'hk4e',
      note: {
        code: 'genshin',
        path: 'dailyNote',
      },
    },
    hsr: {
      name: 'Honkai Star Rail',
      prefix: 'hkrpg',
      actId: 'e202303301540311',
      event: 'luna/os',
      isRedeemable: true,
      signGame: 'hkrpg',
      note: {
        code: 'hkrpg',
        path: 'note',
      },
    },
    hi3: {
      name: 'Honkai Impact 3rd',
      prefix: 'bh3',
      actId: 'e202110291205111',
      event: 'mani',
      isRedeemable: false,
      note: null,
      signGame: 'bh3',
    },
    zzz: {
      name: 'Zenless Zone Zero',
      prefix: 'nap',
      // genshin.py routes.REWARD_URL (overseas)
      actId: 'e202406031448091',
      event: 'luna/zzz/os',
      isRedeemable: true,
      signGame: 'zzz',
      note: {
        // genshin.py RECORD_URL nap + /note
        url: 'https://sg-act-public-api.hoyolab.com/event/game_record_zzz/api/zzz/note',
      },
    },
  };
  public static readonly REDEEM_CODE_API = {
    genshin:
      'https://sg-hk4e-api.hoyoverse.com/common/apicdkey/api/webExchangeCdkey',
    hsr: 'https://sg-hkrpg-api.hoyoverse.com/common/apicdkey/api/webExchangeCdkey',
    hi3: 'https://sg-bh3-api.hoyoverse.com/common/apicdkey/api/webExchangeCdkey',
    // genshin.py CODE_URL: ZZZ only exposes the POST "Risk" variant.
    zzz: 'https://public-operation-nap.hoyoverse.com/common/apicdkey/api/webExchangeCdkeyRisk',
  };

  /** Names in game data (characters, items, sources): official Vietnamese. */
  public static readonly LANGUAGE = 'vi-vn';

  /* HoYoLAB Main API */
  public static readonly BBS_API = 'https://bbs-api-os.hoyolab.com';
  public static readonly ACCOUNT_API = 'https://api-account-os.hoyolab.com';
  public static readonly HK4E_API = 'https://sg-hk4e-api.hoyolab.com';
  public static readonly PUBLIC_API = `https://sg-public-api.hoyolab.com`;
  public static readonly DEFAULT_REFERER = 'https://hoyolab.com';

  /* HoYoLAB API Endpoint */
  public static readonly USER_GAMES_LIST = `${this.ACCOUNT_API}/account/binding/api/getUserGameRolesByCookieToken`;
  public static readonly GAME_RECORD_CARD_API = `${this.BBS_API}/game_record/card/wapi/getGameRecordCard`;
  public static readonly HOYOLAB_NOTE_API = (game: THoyoGame) => {
    const note = this.REDEEM_TARGET[game].note;
    return (
      note.url ?? `${this.BBS_API}/game_record/${note.code}/api/${note.path}`
    );
  };

  /* Daily check-in endpoint */
  public static readonly DAILY_INFO_API = (game: THoyoGame) => {
    return `${getEventBaseUrl(game)}/event/${this.REDEEM_TARGET[game].event}/info?act_id=${
      this.REDEEM_TARGET[game].actId
    }`;
  };

  public static readonly DAILY_REWARD_API = (game: THoyoGame) => {
    return `${getEventBaseUrl(game)}/event/${this.REDEEM_TARGET[game].event}/home?act_id=${
      this.REDEEM_TARGET[game].actId
    }`;
  };

  public static readonly DAILY_CLAIM_API = (game: THoyoGame) => {
    return `${getEventBaseUrl(game)}/event/${this.REDEEM_TARGET[game].event}/sign?act_id=${
      this.REDEEM_TARGET[game].actId
    }`;
  };
}

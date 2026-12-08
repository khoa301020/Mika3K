export interface IHoYoLAB {
  userId: string;
  expiresAt?: Date | null;
  hoyoUsers: Array<IHoYoLABUser>;
  receiveNotify?: boolean | null;
}

export interface IHoYoLABUser {
  remark?: string | null;
  /** Encrypted at rest (`enc:v1:`); service methods hand out plain text. */
  cookieString: string;
  /** Set once we DM'd that this cookie expired; cleared on save. */
  cookieExpiredNotifiedAt?: Date | null;
  /** From app login (encrypted at rest): refreshes cookie_token_v2. */
  stoken?: string | null;
  mid?: string | null;
  /** cookie_token_v2 rejected by redeem (-1071); check-in/notes still run. */
  redeemTokenExpiredAt?: Date | null;
  gameAccounts: Array<IHoYoLABGameAccount>;
}

export class IHoYoLABGameAccount {
  game?: THoyoGame | null;
  game_biz: string;
  region: string;
  game_uid: string;
  nickname: string;
  level: number;
  is_chosen: boolean;
  region_name: string;
  is_official: boolean;
}

export type THoyoGame = 'genshin' | 'hsr' | 'hi3' | 'zzz';

export class IRedeemResult {
  remark: string;
  accounts: Array<IRedeemResultAccount>;
}

export class IRedeemResultAccount {
  nickname: string;
  code?: number;
  message: string;
  game?: THoyoGame;
  uid?: string;
}

export interface INoteHSRData {
  id?: string;
  nickname?: string;
  current_stamina: number;
  max_stamina: number;
  stamina_recover_time: number;
  accepted_epedition_num: number;
  total_expedition_num: number;
  expeditions: Array<IExpeditionHSR>;
  current_train_score: number;
  max_train_score: number;
  current_rogue_score: number;
  max_rogue_score: number;
  weekly_cocoon_cnt: number;
  weekly_cocoon_limit: number;
}

export interface IExpeditionHSR {
  avatars: string[];
  status: string;
  remaining_time: number;
  name: string;
}

export interface INoteGenshinData {
  id?: string;
  nickname?: string;
  current_resin: number;
  max_resin: number;
  resin_recovery_time: string;
  finished_task_num: number;
  total_task_num: number;
  is_extra_task_reward_received: boolean;
  remain_resin_discount_num: number;
  resin_discount_num_limit: number;
  current_expedition_num: number;
  max_expedition_num: number;
  expeditions: Array<IExpeditionGenshin>;
  current_home_coin: number;
  max_home_coin: number;
  home_coin_recovery_time: string;
  calendar_url: string;
  transformer: Transformer;
}

export interface IExpeditionGenshin {
  avatar_side_icon: string;
  status: string;
  remained_time: string;
}

export interface Transformer {
  obtained: boolean;
  recovery_time: RecoveryTime;
  wiki: string;
  noticed: boolean;
  latest_job_id: string;
}

export interface RecoveryTime {
  Day: number;
  Hour: number;
  Minute: number;
  Second: number;
  reached: boolean;
}

export interface IAccountRedeemState {
  uid: string;
  nickname: string;
  game: THoyoGame;
  blocks: string[];
  statusText: string;
}

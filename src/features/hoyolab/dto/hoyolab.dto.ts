import type { THoyoGame } from '../types/hoyolab';
import { BooleanOption, IntegerOption, StringOption } from 'necord';

export class HoyolabSaveTokenDto {
  @StringOption({
    name: 'remark',
    description: 'Remark for this HoYoLAB user (max 20 characters)',
    required: true,
    max_length: 20,
  })
  remark: string;

  @StringOption({
    name: 'cookie',
    description: 'Cookie token string',
    required: true,
  })
  cookie: string;
}

export class HoyolabNoteDto {
  @StringOption({
    name: 'target-game',
    description: 'Target game',
    required: true,
    choices: [
      { name: 'Genshin Impact', value: 'genshin' },
      { name: 'Honkai Star Rail', value: 'hsr' },
      { name: 'Zenless Zone Zero', value: 'zzz' },
    ],
  })
  target: Exclude<THoyoGame, 'hi3'>;
}

export class HoyolabRedeemDto {
  @StringOption({
    name: 'target-game',
    description: 'Target game',
    required: true,
    choices: [
      { name: 'Genshin Impact', value: 'genshin' },
      { name: 'Honkai Star Rail', value: 'hsr' },
      { name: 'Zenless Zone Zero', value: 'zzz' },
    ],
  })
  target: THoyoGame;

  @StringOption({
    name: 'giftcode1',
    description: 'Giftcode 1 (compulsory)',
    required: true,
  })
  giftcode1: string;

  @StringOption({
    name: 'giftcode2',
    description: 'Giftcode 2 (optional)',
    required: false,
  })
  giftcode2?: string;

  @StringOption({
    name: 'giftcode3',
    description: 'Giftcode 3 (optional)',
    required: false,
  })
  giftcode3?: string;

  @StringOption({
    name: 'giftcode4',
    description: 'Giftcode 4 (optional)',
    required: false,
  })
  giftcode4?: string;

  @StringOption({
    name: 'giftcode5',
    description: 'Giftcode 5 (optional)',
    required: false,
  })
  giftcode5?: string;

  @StringOption({
    name: 'giftcode6',
    description: 'Giftcode 6 (optional)',
    required: false,
  })
  giftcode6?: string;

  @StringOption({
    name: 'giftcode7',
    description: 'Giftcode 7 (optional)',
    required: false,
  })
  giftcode7?: string;

  @StringOption({
    name: 'giftcode8',
    description: 'Giftcode 8 (optional)',
    required: false,
  })
  giftcode8?: string;

  @StringOption({
    name: 'giftcode9',
    description: 'Giftcode 9 (optional)',
    required: false,
  })
  giftcode9?: string;

  @StringOption({
    name: 'giftcode10',
    description: 'Giftcode 10 (optional)',
    required: false,
  })
  giftcode10?: string;
}

export class HoyolabDeleteRemarkDto {
  @StringOption({
    name: 'remark',
    description:
      'Remarks of the account (use `/hoyolab info` to see info containing remarks)',
    required: true,
  })
  remark: string;
}

export class HoyolabReminderDto {
  @BooleanOption({
    name: 'enabled',
    description: 'Bật/tắt nhắc nhở stamina, expedition (DM)',
    required: false,
  })
  enabled?: boolean;

  @StringOption({
    name: 'game',
    description: 'Game để đặt ngưỡng stamina',
    required: false,
    choices: [
      { name: 'Genshin Impact (Resin)', value: 'genshin' },
      { name: 'Honkai Star Rail (Trailblaze Power)', value: 'hsr' },
      { name: 'Zenless Zone Zero (Battery)', value: 'zzz' },
    ],
  })
  game?: 'genshin' | 'hsr' | 'zzz';

  @IntegerOption({
    name: 'threshold',
    description: 'Ngưỡng stamina để nhắc (0 = mặc định: max - 10)',
    required: false,
    min_value: 0,
    max_value: 999,
  })
  threshold?: number;

  @BooleanOption({
    name: 'expeditions',
    description: 'Nhắc khi expedition / assignment xong',
    required: false,
  })
  expeditions?: boolean;

  @BooleanOption({
    name: 'realm_currency',
    description: 'Nhắc khi Realm Currency (Genshin) đầy',
    required: false,
  })
  realmCurrency?: boolean;

  @BooleanOption({
    name: 'auto_redeem',
    description: 'Tự nhập code mới khi vừa ra',
    required: false,
  })
  autoRedeem?: boolean;

  @BooleanOption({
    name: 'daily_tasks',
    description:
      'Nhắc trước giờ reset của server 3 tiếng và 30 phút nếu chưa làm nhiệm vụ ngày',
    required: false,
  })
  dailyTasks?: boolean;
}

export class HoyolabNotifyDto {
  @StringOption({
    name: 'via',
    description: 'Gửi qua đâu',
    required: true,
    choices: [
      { name: 'Discord DM', value: 'discord' },
      { name: 'Telegram', value: 'telegram' },
      { name: 'Cả hai', value: 'both' },
      { name: 'Không gửi (tác vụ vẫn chạy)', value: 'none' },
    ],
  })
  via: 'discord' | 'telegram' | 'both' | 'none';

  @StringOption({
    name: 'type',
    description: 'Loại thông báo (bỏ trống = tất cả)',
    required: false,
    choices: [
      { name: 'Tất cả', value: 'all' },
      { name: 'Tự nhập code', value: 'redeem' },
      { name: 'Nhiệm vụ ngày', value: 'dailyTasks' },
      { name: 'Stamina / expedition', value: 'stamina' },
      { name: 'Việc tuần (tối Chủ nhật)', value: 'weekly' },
      { name: 'Endgame sắp hết mùa', value: 'endgame' },
      { name: 'Thu nhập tháng (ngày 1)', value: 'diary' },
      { name: 'Cookie hết hạn', value: 'cookie' },
    ],
  })
  type?:
    | 'all'
    | 'redeem'
    | 'dailyTasks'
    | 'stamina'
    | 'cookie'
    | 'weekly'
    | 'endgame'
    | 'diary';
}

export class HoyolabLinkDto {
  @StringOption({
    name: 'platform',
    description: 'Nền tảng cần liên kết',
    required: true,
    choices: [{ name: 'Telegram', value: 'telegram' }],
  })
  platform: 'telegram';

  @StringOption({
    name: 'action',
    description: 'Liên kết (mặc định) hoặc huỷ liên kết',
    required: false,
    choices: [
      { name: 'Liên kết / tạo mã mới', value: 'link' },
      { name: 'Huỷ liên kết', value: 'unlink' },
    ],
  })
  action?: 'link' | 'unlink';
}

export class HoyolabRunJobDto {
  @StringOption({
    name: 'job',
    description: 'Tác vụ cần chạy ngay (owner)',
    required: true,
    choices: [
      { name: 'Tự nhập code mới', value: 'autoRedeem' },
      { name: 'Nhắc nhiệm vụ ngày', value: 'dailyTasks' },
      { name: 'Nhắc stamina / expedition', value: 'reminders' },
      { name: 'Điểm danh', value: 'dailySign' },
    ],
  })
  job: 'autoRedeem' | 'dailyTasks' | 'reminders' | 'dailySign';
}

export class HoyolabLoginDto {
  @StringOption({
    name: 'remark',
    description: 'Tên gợi nhớ cho tài khoản (trùng remark cũ = thay thế)',
    required: true,
    max_length: 20,
  })
  remark: string;
}

export class HoyolabCharactersDto {
  @StringOption({
    name: 'target-game',
    description: 'Game',
    required: true,
    choices: [
      { name: 'Genshin Impact', value: 'genshin' },
      { name: 'Honkai Star Rail', value: 'hsr' },
    ],
  })
  target: 'genshin' | 'hsr';

  @StringOption({
    name: 'uid',
    description: 'UID trong game (mặc định: tài khoản level cao nhất)',
    required: false,
  })
  uid?: string;
}

export class HoyolabDiaryDto {
  @IntegerOption({
    name: 'month',
    description:
      'Tháng (1-12, mặc định tháng này; HoYoLAB giữ 3 tháng gần nhất)',
    required: false,
    min_value: 1,
    max_value: 12,
  })
  month?: number;
}

export class HoyolabPullsDto {
  @StringOption({
    name: 'target-game',
    description: 'Game (mặc định: tất cả)',
    required: false,
    choices: [
      { name: 'Genshin Impact', value: 'genshin' },
      { name: 'Honkai Star Rail', value: 'hsr' },
      { name: 'Zenless Zone Zero', value: 'zzz' },
    ],
  })
  target?: 'genshin' | 'hsr' | 'zzz';
}

import { Inject, Injectable, OnModuleInit, Optional } from '@nestjs/common';
import { AdminPreviewRegistry } from '../admin-preview/admin-preview.registry';
import type {
  PreviewInput,
  PreviewPlatform,
  PreviewScenario,
} from '../admin-preview/admin-preview.types';
import {
  buildDailyTaskReminder,
  buildRedeemSummary,
  dailyTaskStatus,
  staminaCard,
} from './hoyolab-messages';
import {
  DEFAULT_REMINDER_SETTINGS,
  evaluateReminders,
} from './hoyolab-reminder.logic';
import {
  discordPayload,
  HoyolabNotifier,
  telegramHtml,
  THoyoMessage,
} from './hoyolab.notifier';

const REDEEM_SAMPLE = [
  {
    game: 'genshin',
    nickname: 'Beast666',
    uid: '809442226',
    lines: [
      {
        code: 'BDDXLL2RKD9S',
        outcome: 'ok',
        rewards: "Primogem*60;Adventurer's Experience*5",
      },
      { code: 'GENSHINGIFT', outcome: 'used' },
    ],
  },
  {
    game: 'hsr',
    nickname: 'Beast666',
    uid: '809576191',
    lines: [
      { code: '5S6ZHRWTDNJB', outcome: 'ok', rewards: '60 stellar jade' },
      { code: 'STARRAILGIFT', outcome: 'error', message: 'Too many attempts' },
    ],
  },
];

const DAILY_SAMPLE = [
  {
    game: 'genshin',
    nickname: 'Beast666',
    uid: '809442226',
    status: dailyTaskStatus('genshin', {
      finished_task_num: 2,
      total_task_num: 4,
    }),
  },
  {
    game: 'hsr',
    nickname: 'Beast666',
    uid: '809576191',
    status: dailyTaskStatus('hsr', {
      current_train_score: 300,
      max_train_score: 500,
    }),
  },
  {
    game: 'zzz',
    nickname: 'Beast666',
    uid: '1300000000',
    status: dailyTaskStatus('zzz', { vitality: { current: 200, max: 400 } }),
  },
];

const STAMINA_SAMPLE = [
  {
    game: 'genshin',
    nickname: 'Beast666',
    uid: '809442226',
    lines: evaluateReminders(
      'genshin',
      {
        current_resin: 191,
        max_resin: 200,
        resin_recovery_time: '4320',
        expeditions: [{ status: 'Finished' }],
        current_home_coin: 2400,
        max_home_coin: 2400,
      },
      DEFAULT_REMINDER_SETTINGS,
    ).alerts,
  },
  {
    game: 'hsr',
    nickname: 'Beast666',
    uid: '809576191',
    lines: evaluateReminders(
      'hsr',
      { current_stamina: 300, max_stamina: 300, expeditions: [] },
      DEFAULT_REMINDER_SETTINGS,
    ).alerts,
  },
];

/** Owner-only dashboard previews of HoYoLAB notifications. */
@Injectable()
export class HoyolabPreviewScenarios implements OnModuleInit {
  constructor(
    @Optional()
    @Inject(AdminPreviewRegistry)
    private readonly registry: AdminPreviewRegistry | null,
    private readonly notifier: HoyolabNotifier,
  ) {}

  onModuleInit(): void {
    this.registry?.register(
      this.scenario(
        'hoyolab.autoRedeem',
        'Tự redeem code mới',
        REDEEM_SAMPLE,
        (data) => buildRedeemSummary(data as any),
      ),
      this.scenario(
        'hoyolab.dailyTasks',
        'Nhắc nhiệm vụ ngày 00:00 / 02:30',
        DAILY_SAMPLE,
        (data) => buildDailyTaskReminder(data as any),
      ),
      this.scenario(
        'hoyolab.stamina',
        'Nhắc stamina / expedition',
        STAMINA_SAMPLE,
        (data) => staminaCard(data as any),
      ),
    );
  }

  private scenario(
    id: string,
    label: string,
    sample: unknown,
    build: (data: unknown) => THoyoMessage | null,
  ): PreviewScenario {
    const text = (input: PreviewInput): THoyoMessage => {
      let data: unknown;
      try {
        data = JSON.parse(String(input.data));
      } catch {
        data = sample;
      }
      return build(data) ?? '(không có gì để gửi)';
    };
    return {
      id,
      module: 'hoyolab',
      label,
      platforms: ['discord', 'telegram'],
      fields: [
        {
          key: 'data',
          label: 'Dữ liệu (JSON)',
          type: 'json',
        },
      ],
      seed: async () => ({
        data: JSON.stringify(sample, null, 2),
      }),
      render: async (input) => {
        const t = text(input);
        return {
          discord: discordPayload(t),
          telegram: { text: telegramHtml(t), parse_mode: 'HTML' },
        };
      },
      send: async (input, platforms: PreviewPlatform[], to) => {
        const t = text(input);
        if (platforms.includes('discord') && to.discordUserId)
          await this.notifier.toDiscord(to.discordUserId, t);
        if (platforms.includes('telegram') && to.telegramChatId)
          await this.notifier.toTelegram(to.telegramChatId, t);
      },
    };
  }
}

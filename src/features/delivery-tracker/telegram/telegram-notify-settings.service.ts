import { editRich, sendRich } from '../../../core/telegram/telegram-rich';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Composer, Context, InlineKeyboard } from 'grammy';
import { Model } from 'mongoose';
import { TelegramService } from '../../../core/telegram';
import { getTime } from '../../../shared/utils';
import { DeliveryTrackerConstants } from '../delivery-tracker.constants';
import { DeliveryStatus } from '../delivery-tracker.types';
import type { TrackingEvent } from '../notifiers/tracking-notifier';
import {
  TelegramChatSettings,
  TelegramChatSettingsDocument,
} from './telegram-chat-settings.schema';

/** Night window in the bot's timezone: [start, end) hours, wraps midnight. */
export const QUIET_NIGHT_HOURS = { start: 22, end: 7 } as const;

/** Updates worth a sound even when in-transit updates are silent. */
export const MILESTONE_STATUSES = new Set<DeliveryStatus>([
  DeliveryStatus.OUT_FOR_DELIVERY,
  DeliveryStatus.DELIVERED,
  DeliveryStatus.FAILED,
  DeliveryStatus.RETURNED,
  DeliveryStatus.CANCELLED,
]);

export type QuietKey = 'quietTransit' | 'quietNight';
export type QuietSettings = Record<QuietKey, boolean>;

/**
 * Settings keys for Discord destinations, stored in the same collection
 * (their `chatId` never collides with a numeric Telegram chat id).
 */
export const discordQuietKey = {
  channel: (channelId: string) => `dc:ch:${channelId}`,
  dm: (userId: string) => `dc:dm:${userId}`,
};

const CB_TOGGLE = 'n:';
const KEYS: Record<string, QuietKey> = { t: 'quietTransit', n: 'quietNight' };

/** Per-chat notification sound settings: /silent with two toggles. */
@Injectable()
export class TelegramNotifySettingsService implements OnModuleInit {
  private readonly logger = new Logger(TelegramNotifySettingsService.name);
  /** chatId → settings, so each update does not hit MongoDB. */
  private readonly cache = new Map<string, QuietSettings>();

  constructor(
    private readonly telegram: TelegramService,
    @InjectModel(TelegramChatSettings.name)
    private readonly settingsModel: Model<TelegramChatSettingsDocument>,
  ) {}

  onModuleInit(): void {
    if (!this.telegram.enabled) return;
    const c = new Composer<Context>();
    c.command('silent', (ctx) => this.show(ctx));
    c.callbackQuery(/^n:([tn])$/, (ctx) => this.toggle(ctx, ctx.match[1]));
    this.telegram.use(c);
  }

  async get(chatId: string): Promise<QuietSettings> {
    const cached = this.cache.get(chatId);
    if (cached) return cached;
    const doc = await this.settingsModel.findOne({ chatId }).lean();
    const settings = {
      quietTransit: !!doc?.quietTransit,
      quietNight: !!doc?.quietNight,
    };
    this.cache.set(chatId, settings);
    return settings;
  }

  async set(
    chatId: string,
    patch: Partial<QuietSettings>,
  ): Promise<QuietSettings> {
    const next = { ...(await this.get(chatId)), ...patch };
    await this.settingsModel.updateOne(
      { chatId },
      { $set: patch },
      { upsert: true },
    );
    this.cache.set(chatId, next);
    return next;
  }

  /** Whether this event should be sent without sound in this chat. */
  async isSilent(
    chatId: string,
    event: TrackingEvent,
    now = new Date(),
  ): Promise<boolean> {
    const s = await this.get(chatId);
    if (s.quietNight && isNight(now)) return true;
    if (s.quietTransit) {
      // Only routine updates go silent; lifecycle notices (stale, closed)
      // and milestones keep their sound.
      return event.kind === 'update' && !MILESTONE_STATUSES.has(event.status);
    }
    return false;
  }

  /** The /silent panel text. */
  panelText(s: QuietSettings): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    const night = `${pad(QUIET_NIGHT_HOURS.start)}:00–${pad(QUIET_NIGHT_HOURS.end)}:00`;
    return (
      '<h4>🔔 Âm báo cập nhật đơn</h4>' +
      '<table compact>' +
      `<tr><td>${s.quietTransit ? '🔕' : '🔔'} Trung chuyển</td><td><b>${s.quietTransit ? 'im lặng' : 'có âm báo'}</b></td></tr>` +
      `<tr><td>${s.quietNight ? '🌙' : '☀️'} Ban đêm ${night}</td><td><b>${s.quietNight ? 'im lặng tất cả' : 'bình thường'}</b></td></tr>` +
      '</table>' +
      '<footer>Mốc quan trọng (đang giao, đã giao, thất bại, hoàn hàng) luôn có âm báo. Tin vẫn gửi đầy đủ, chỉ không rung/kêu.</footer>'
    );
  }

  panelKeyboard(s: QuietSettings): InlineKeyboard {
    return new InlineKeyboard()
      .text(
        s.quietTransit ? '🔔 Âm trung chuyển' : '🔕 Im trung chuyển',
        `${CB_TOGGLE}t`,
      )
      .text(s.quietNight ? '☀️ Âm ban đêm' : '🌙 Im lặng đêm', `${CB_TOGGLE}n`);
  }

  private async show(ctx: Context): Promise<void> {
    const s = await this.get(String(ctx.chat!.id));
    await sendRich(ctx.api, ctx.chat!.id, this.panelText(s), {
      reply_markup: this.panelKeyboard(s),
    });
  }

  private async toggle(ctx: Context, short: string): Promise<void> {
    const chat = ctx.chat;
    const key = KEYS[short];
    if (!chat || !key) return void ctx.answerCallbackQuery();
    if (chat.type !== 'private') {
      const member = await ctx.getChatMember(ctx.from!.id);
      if (member.status !== 'administrator' && member.status !== 'creator') {
        await ctx.answerCallbackQuery({
          text: '🔒 Chỉ admin của nhóm mới đổi được.',
          show_alert: true,
        });
        return;
      }
    }
    const chatId = String(chat.id);
    const current = await this.get(chatId);
    const next = await this.set(chatId, { [key]: !current[key] });
    await ctx.answerCallbackQuery({ text: 'Đã lưu' });
    const msg = ctx.callbackQuery?.message;
    if (!msg) return;
    await editRich(ctx.api, msg.chat.id, msg.message_id, this.panelText(next), {
      reply_markup: this.panelKeyboard(next),
    }).catch((err) => this.logger.warn(`Could not refresh /silent: ${err}`));
  }
}

/** True between QUIET_NIGHT_HOURS.start and .end in the bot's timezone. */
export function isNight(now: Date): boolean {
  const hour = Number(getTime(now, DeliveryTrackerConstants.TIMEZONE, 'HH'));
  const { start, end } = QUIET_NIGHT_HOURS;
  return start > end
    ? hour >= start || hour < end
    : hour >= start && hour < end;
}

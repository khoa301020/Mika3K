import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Composer, Context, InlineKeyboard, InputFile } from 'grammy';
import { InputMediaPhoto } from 'grammy/types';
import { Model } from 'mongoose';
import * as QRCode from 'qrcode';
import { TelegramService } from '../../../core/telegram';
import { DeliveryTrackerHelper } from '../delivery-tracker.helper';
import {
  DeliveryProvider,
  DeliveryTrackerError,
} from '../delivery-tracker.types';
import { CrossPlatformTrackService } from '../linking/cross-platform-track.service';
import { TELEGRAM_OWNER_PREFIX } from '../notifiers/tracking-notifier';
import { SpxProvider } from '../providers/spx/spx.provider';
import {
  TelegramChatSettings,
  TelegramChatSettingsDocument,
} from './telegram-chat-settings.schema';
import { CB, TelegramTrackFormatter } from './telegram-track.formatter';

const MAX_CODES_PER_MESSAGE = 10;
/** Digits required right after the prefix, so words like "VNPAY" never match. */
const MIN_DIGITS = 8;

/**
 * `/qr on|off` per chat. When on, every message (text or photo caption) with
 * an SPX code gets a reply with the code's QR image, so it can be scanned
 * at the counter. In groups only admins can switch it.
 */
@Injectable()
export class TelegramQrHandler implements OnModuleInit {
  private readonly logger = new Logger(TelegramQrHandler.name);
  private readonly codeRegex: RegExp;
  /** chatId → enabled, so normal chat messages don't hit MongoDB. */
  private readonly cache = new Map<string, boolean>();

  constructor(
    private readonly telegram: TelegramService,
    @InjectModel(TelegramChatSettings.name)
    private readonly settingsModel: Model<TelegramChatSettingsDocument>,
    spxProvider: SpxProvider,
    private readonly trackerHelper: DeliveryTrackerHelper,
    private readonly crossTrack: CrossPlatformTrackService,
    private readonly fmt: TelegramTrackFormatter,
  ) {
    // Same prefixes the SPX tracker accepts (SPXVN…, international VN…).
    const prefixes = [...spxProvider.codePrefixes]
      .sort((a, b) => b.length - a.length)
      .join('|');
    this.codeRegex = new RegExp(
      `(?<![A-Z0-9])(?:${prefixes})\\d{${MIN_DIGITS},}[A-Z0-9]*(?![A-Z0-9])`,
      'gi',
    );
  }

  onModuleInit(): void {
    if (!this.telegram.enabled) return;
    const c = new Composer<Context>();
    c.command('qr', (ctx) => this.toggle(ctx, ctx.match));
    c.callbackQuery(/^q:t:([A-Z0-9]{6,40})$/, (ctx) =>
      this.trackFromQr(ctx, ctx.match[1]),
    );
    c.on(['message:text', 'message:caption'], (ctx, next) =>
      this.onMessage(ctx, next),
    );
    this.telegram.use(c);
  }

  extractCodes(text: string): string[] {
    const found = text.match(this.codeRegex) ?? [];
    return [...new Set(found.map((c) => c.toUpperCase()))].slice(
      0,
      MAX_CODES_PER_MESSAGE,
    );
  }

  private async isEnabled(chatId: string): Promise<boolean> {
    const cached = this.cache.get(chatId);
    if (cached !== undefined) return cached;
    const settings = await this.settingsModel.findOne({ chatId }).lean();
    const enabled = !!settings?.qrEnabled;
    this.cache.set(chatId, enabled);
    return enabled;
  }

  private async toggle(ctx: Context, arg: string): Promise<void> {
    const chatId = String(ctx.chat!.id);
    const value = (arg ?? '').trim().toLowerCase();

    if (value !== 'on' && value !== 'off') {
      const enabled = await this.isEnabled(chatId);
      await ctx.reply(
        `🔳 Tạo QR cho mã SPX đang <b>${enabled ? 'bật' : 'tắt'}</b> trong chat này.\nDùng /qr on hoặc /qr off.`,
        { parse_mode: 'HTML' },
      );
      return;
    }

    if (ctx.chat!.type !== 'private') {
      const member = await ctx.getChatMember(ctx.from!.id);
      if (member.status !== 'administrator' && member.status !== 'creator') {
        await ctx.reply('🔒 Chỉ admin của nhóm mới bật/tắt được QR.');
        return;
      }
    }

    const enabled = value === 'on';
    await this.settingsModel.updateOne(
      { chatId },
      { $set: { qrEnabled: enabled } },
      { upsert: true },
    );
    this.cache.set(chatId, enabled);

    const groupHint =
      enabled && ctx.chat!.type !== 'private'
        ? '\n\nℹ️ Để bot đọc được mọi tin nhắn trong nhóm: cho bot làm admin, hoặc tắt Group Privacy của bot trong @BotFather rồi thêm lại bot vào nhóm.'
        : '';
    await ctx.reply(
      enabled
        ? `✅ Đã bật: tin nhắn có mã SPX sẽ được trả lời bằng mã QR.${groupHint}`
        : '⏹ Đã tắt tạo QR trong chat này.',
    );
  }

  private async onMessage(ctx: Context, next: () => Promise<void>) {
    const msg = ctx.message!;
    const text = msg.text ?? msg.caption ?? '';
    // Commands belong to other handlers; never react to bots (loops).
    if (text.startsWith('/') || msg.from?.is_bot || msg.via_bot) {
      return next();
    }
    if (!(await this.isEnabled(String(ctx.chat!.id)))) return next();

    const codes = this.extractCodes(text).filter(
      (code) =>
        this.trackerHelper.detectProvider(code) === DeliveryProvider.SPX,
    );
    if (!codes.length) return next();

    try {
      await ctx.replyWithChatAction('upload_photo');
      const images = await Promise.all(
        codes.map((code) =>
          QRCode.toBuffer(code, { type: 'png', width: 512, margin: 2 }),
        ),
      );
      const reply_parameters = {
        message_id: msg.message_id,
        allow_sending_without_reply: true,
      };

      if (codes.length === 1) {
        await ctx.replyWithPhoto(new InputFile(images[0], `${codes[0]}.png`), {
          caption: `<code>${this.fmt.escape(codes[0])}</code>`,
          parse_mode: 'HTML',
          reply_parameters,
          reply_markup: new InlineKeyboard().text(
            '📦 Theo dõi đơn này',
            CB.qrTrack + codes[0],
          ),
        });
        return;
      }

      const media: InputMediaPhoto[] = codes.map((code, i) => ({
        type: 'photo',
        media: new InputFile(images[i], `${code}.png`),
        caption: `<code>${this.fmt.escape(code)}</code>`,
        parse_mode: 'HTML',
      }));
      await ctx.replyWithMediaGroup(media, { reply_parameters });
    } catch (err) {
      this.logger.warn(`QR reply failed: ${String(err)}`);
    }
  }

  /** 📦 button under a QR: track that code for whoever pressed it, in this chat. */
  private async trackFromQr(ctx: Context, code: string): Promise<void> {
    if (!ctx.from) return;
    const from = ctx.from;
    const ownerId = `${TELEGRAM_OWNER_PREFIX}${from.id}`;
    const chatId = String(ctx.chat?.id ?? from.id);
    try {
      const result = await this.crossTrack.track(
        code,
        DeliveryProvider.SPX,
        code,
        ownerId,
        [{ userId: ownerId, chatId, type: 'telegram', status: 'approved' }],
      );
      await ctx.answerCallbackQuery('Đã bắt đầu theo dõi.');
      await ctx.reply(
        this.fmt.info(
          result.tracker,
          `✅ <b>${this.fmt.escape(from.first_name)}</b> đã bắt đầu theo dõi đơn này.`,
        ),
        {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
          reply_markup: this.fmt.trackerKeyboard(result.tracker),
        },
      );
    } catch (err) {
      await ctx.answerCallbackQuery({
        text:
          err instanceof DeliveryTrackerError && err.code === 'TRACKER_EXISTS'
            ? 'Bạn đã theo dõi mã này rồi.'
            : 'Không theo dõi được, thử lại sau.',
        show_alert: true,
      });
    }
  }
}

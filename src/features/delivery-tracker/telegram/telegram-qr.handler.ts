import { sendRich } from '../../../core/telegram/telegram-rich';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Composer, Context, InlineKeyboard, InputFile } from 'grammy';
import { InputMediaPhoto } from 'grammy/types';
import { Model } from 'mongoose';
import * as QRCode from 'qrcode';
import { TelegramService } from '../../../core/telegram';
import { DeliveryTrackerHelper } from '../delivery-tracker.helper';
import { DeliveryTrackerService } from '../delivery-tracker.service';
import { DeliveryProvider } from '../delivery-tracker.types';
import { SpxProvider } from '../providers/spx/spx.provider';
import {
  TelegramChatSettings,
  TelegramChatSettingsDocument,
} from './telegram-chat-settings.schema';
import { DeliveryTrackerDocument } from '../schemas/delivery-tracker.schema';
import {
  isAwaitingPickup,
  TelegramQrPinService,
} from './telegram-qr-pin.service';
import { TelegramTrackCommands } from './telegram-track.commands';
import { CB } from './telegram-track.formatter';
import { TelegramTrackerUiService } from './telegram-tracker-ui.service';

const MAX_CODES_PER_MESSAGE = 10;
/** Digits required right after the prefix, so words like "VNPAY" never match. */
const MIN_DIGITS = 8;
const REMARK_MAX_LENGTH = 100;
/** Punctuation people put between a code and its remark. */
const REMARK_TRIM = /^[\s\-–—:;,.|/]+|[\s\-–—:;,.|/]+$/g;

/** `--no-tracking` (also --no--tracking, --notrack): QR only, no tracking. */
const NO_TRACK_FLAG = /(^|\s)--?no-{0,2}track(?:ing)?(?=\s|$)/gi;

export function hasNoTrackFlag(text: string): boolean {
  return new RegExp(NO_TRACK_FLAG.source, 'i').test(text);
}

export interface FoundCode {
  code: string;
  /** Text written next to the code in the same message, if any. */
  remark: string | null;
}

/**
 * `/qr on|off` per chat. When on, every message (text or photo caption) with
 * an SPX code gets a reply with the code's QR image, and the code is tracked
 * right away (✅ on the caption). Text next to a code is its remark; a bare
 * code gets a remark question. In groups only admins can switch QR on or off.
 * 📦 under a QR is only left when tracking failed, to retry.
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
    private readonly commands: TelegramTrackCommands,
    private readonly ui: TelegramTrackerUiService,
    private readonly trackerService: DeliveryTrackerService,
    private readonly pins: TelegramQrPinService,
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
    c.callbackQuery(/^t:q:([a-f0-9]{24})$/, (ctx) =>
      this.showQr(ctx, ctx.match[1]),
    );
    // A group became a supergroup: its settings, pins and trackers follow.
    c.on('message:migrate_to_chat_id', async (ctx, next) => {
      await this.migrateChat(
        String(ctx.chat.id),
        String(ctx.message.migrate_to_chat_id),
      );
      return next();
    });
    c.on(['message:text', 'message:caption'], (ctx, next) =>
      this.onMessage(ctx, next),
    );
    this.telegram.use(c);
    // Strangers' SPX codes in groups wait for owner approval, then get handled.
    this.telegram.addTrigger((text) => this.findCodes(text).length > 0);
  }

  /**
   * SPX codes in a message with the text that belongs to each: what follows
   * it up to the next code. With a single code, the rest of the message
   * (before and after it) is the remark.
   */
  findCodes(rawText: string): FoundCode[] {
    // The flag is an instruction, never part of a remark.
    const text = rawText.replace(NO_TRACK_FLAG, ' ');
    const matches = [...text.matchAll(this.codeRegex)].filter(
      (m) => this.trackerHelper.detectProvider(m[0]) === DeliveryProvider.SPX,
    );
    const seen = new Set<string>();
    const found: FoundCode[] = [];
    matches.forEach((m, i) => {
      const code = m[0].toUpperCase();
      if (seen.has(code)) return;
      seen.add(code);
      const end = m.index + m[0].length;
      const nextStart = matches[i + 1]?.index ?? text.length;
      // One code: everything else in the message is the remark, wherever it
      // is ("SPXVN… Tai nghe", "Tai nghe SPXVN…", "Tai nghe SPXVN… đỏ").
      // Several codes: each takes the text up to the next code.
      const remark =
        matches.length === 1
          ? this.cleanRemark(
              `${this.cleanRemark(text.slice(0, m.index)) ?? ''} ${text.slice(end)}`,
            )
          : this.cleanRemark(text.slice(end, nextStart));
      found.push({ code, remark });
    });
    return found.slice(0, MAX_CODES_PER_MESSAGE);
  }

  private cleanRemark(text: string): string | null {
    const value = text.replace(/\s+/g, ' ').replace(REMARK_TRIM, '').trim();
    return value ? value.slice(0, REMARK_MAX_LENGTH) : null;
  }

  async migrateChat(from: string, to: string): Promise<void> {
    try {
      const exists = await this.settingsModel.exists({ chatId: to });
      if (!exists) {
        await this.settingsModel.updateOne(
          { chatId: from },
          { $set: { chatId: to } },
        );
      }
      await this.pins.migrateChat(from, to);
      await this.trackerService.migrateTelegramChat(from, to);
      this.cache.delete(from);
      this.cache.delete(to);
      this.logger.log(`Telegram chat ${from} migrated to ${to}`);
    } catch (err) {
      this.logger.warn(`Migrating chat ${from} failed: ${String(err)}`);
    }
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
    const isGroup = ctx.chat!.type !== 'private';

    if (value !== 'on' && value !== 'off') {
      const enabled = await this.isEnabled(chatId);
      await ctx.reply(
        `🔳 Tạo QR cho mã SPX đang <b>${enabled ? 'bật' : 'tắt'}</b> trong chat này.\nDùng /qr on hoặc /qr off.`,
        { parse_mode: 'HTML' },
      );
      return;
    }

    if (isGroup) {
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

    const hint =
      enabled && isGroup && !(await this.canReadGroup(ctx))
        ? '<aside>⚠️ Bot chưa đọc được tin nhắn thường trong nhóm này. Cho bot làm admin, hoặc tắt Group Privacy của bot trong @BotFather rồi thêm lại bot vào nhóm.</aside>'
        : '';
    await sendRich(
      ctx.api,
      ctx.chat!.id,
      enabled
        ? '<p>✅ <b>Đã bật QR</b>: tin nhắn có mã SPX sẽ được trả lời bằng mã QR và tự theo dõi.</p>' +
            '<ul><li>Ghi chú viết ngay sau mã: <code>SPXVN… Tai nghe</code></li>' +
            '<li>Thêm <code>--notrack</code> để chỉ lấy QR</li>' +
            '<li>QR được ghim tới khi hãng lấy hàng</li></ul>' +
            hint
        : '<p>⏹ Đã tắt tạo QR trong chat này.</p>',
    );
  }

  /** Privacy mode off, or the bot is an admin here. */
  private async canReadGroup(ctx: Context): Promise<boolean> {
    const me = this.telegram.bot!.botInfo;
    if (me.can_read_all_group_messages) return true;
    try {
      const member = await ctx.getChatMember(me.id);
      return member.status === 'administrator';
    } catch {
      return false;
    }
  }

  private async onMessage(ctx: Context, next: () => Promise<void>) {
    const msg = ctx.message!;
    const text = msg.text ?? msg.caption ?? '';
    // Commands belong to other handlers; never react to bots (loops).
    if (text.startsWith('/') || msg.from?.is_bot || msg.via_bot) {
      return next();
    }
    const chatId = String(ctx.chat!.id);
    if (!(await this.isEnabled(chatId))) return next();

    const found = this.findCodes(text);
    if (!found.length) return next();
    const noTrack = hasNoTrackFlag(text);

    try {
      await ctx.replyWithChatAction('upload_photo');
      const images = await Promise.all(
        found.map((f) =>
          QRCode.toBuffer(f.code, { type: 'png', width: 512, margin: 2 }),
        ),
      );
      // Dropping a code tracks it here (already tracked: kept as is),
      // unless the message says --no-tracking.
      // One by one: the same code twice must not race into two trackers.
      const tracked: (DeliveryTrackerDocument | null)[] = [];
      const created = new Set<string>();
      for (const f of found) {
        let t = await this.commands.findInScope(ctx, f.code);
        if (!t && !noTrack) {
          t = await this.commands.trackInScope(
            ctx,
            f.code,
            f.remark,
            'here',
            msg.message_id,
            true,
          );
          if (t) created.add(f.code);
        }
        tracked.push(t);
      }
      const reply_parameters = {
        message_id: msg.message_id,
        allow_sending_without_reply: true,
      };

      if (found.length === 1) {
        const tracker = tracked[0];
        const sent = await ctx.replyWithPhoto(
          new InputFile(images[0], `${found[0].code}.png`),
          {
            caption: this.ui.qrCaption(
              found[0].code,
              tracker?.remark ?? found[0].remark ?? undefined,
              !!tracker,
            ),
            parse_mode: 'HTML',
            reply_parameters,
            reply_markup: tracker
              ? this.ui.trackedQrKeyboard(tracker)
              : new InlineKeyboard().text(
                  '📦 Theo dõi đơn này',
                  CB.qrTrack + found[0].code,
                ),
          },
        );
        this.ui.rememberQrMessage(chatId, found[0].code, sent.message_id, true);
        await this.pinIfWaiting(
          chatId,
          sent.message_id,
          found[0].code,
          tracker,
        );
        await this.askMissingRemarks(ctx, found, tracked, created);
        return;
      }

      // Albums cannot carry buttons: one album, then one row of 📦 buttons.
      const media: InputMediaPhoto[] = found.map((f, i) => ({
        type: 'photo',
        media: new InputFile(images[i], `${f.code}.png`),
        caption: this.ui.qrCaption(
          f.code,
          tracked[i]?.remark ?? f.remark ?? undefined,
          !!tracked[i],
        ),
        parse_mode: 'HTML',
      }));
      const album = await ctx.replyWithMediaGroup(media, { reply_parameters });
      album.forEach((m, i) =>
        this.ui.rememberQrMessage(chatId, found[i].code, m.message_id, false),
      );
      for (const [i, m] of album.entries()) {
        await this.pinIfWaiting(
          chatId,
          m.message_id,
          found[i].code,
          tracked[i],
        );
      }

      const untracked = found.filter((_, i) => !tracked[i]);
      if (untracked.length && !noTrack) {
        const kb = new InlineKeyboard();
        untracked.forEach((f, i) => {
          kb.text(`📦 …${f.code.slice(-6)}`, CB.qrTrack + f.code);
          if (i % 2 === 1) kb.row();
        });
        await ctx.reply('⚠️ Chưa theo dõi được, bấm để thử lại:', {
          reply_parameters,
          reply_markup: kb,
        });
      }
      await this.askMissingRemarks(ctx, found, tracked, created);
    } catch (err) {
      this.logger.warn(`QR reply failed: ${String(err)}`);
    }
  }

  /**
   * Pin a QR until the parcel is picked up, tracked or not (--no-tracking
   * too). A tracked code already past pickup is not pinned; an untracked
   * one is, and the pickup check unpins it if needed.
   */
  private async pinIfWaiting(
    chatId: string,
    messageId: number,
    code: string,
    tracker: DeliveryTrackerDocument | null,
  ): Promise<void> {
    if (tracker && !isAwaitingPickup(tracker.lastKnownStatus)) return;
    await this.pins.pin(chatId, messageId, code);
  }

  /** Remark question for codes just tracked without one, after the QR. */
  private async askMissingRemarks(
    ctx: Context,
    found: FoundCode[],
    tracked: (DeliveryTrackerDocument | null)[],
    created: Set<string>,
  ): Promise<void> {
    for (const [i, f] of found.entries()) {
      const t = tracked[i];
      if (!t || f.remark || !created.has(f.code)) continue;
      await this.ui.askRemark(
        String(ctx.chat!.id),
        t,
        ctx.from,
        ctx.message?.message_id,
      );
    }
  }

  /** 🔳 Mã QR under a tracker card: the QR of the full code. */
  private async showQr(ctx: Context, trackerId: string): Promise<void> {
    const tracker = await this.trackerService.getTrackerById(trackerId);
    const code = tracker
      ? tracker.providerMeta?.displayCode || tracker.trackingCode
      : null;
    // Only trackers this chat can see (same scope as the other buttons).
    if (!code || !(await this.commands.findInScope(ctx, code))) {
      await ctx.answerCallbackQuery({
        text: 'Không tìm thấy đơn này.',
        show_alert: true,
      });
      return;
    }
    await ctx.answerCallbackQuery();
    const image = await QRCode.toBuffer(code, {
      type: 'png',
      width: 512,
      margin: 2,
    });
    const sent = await ctx.replyWithPhoto(new InputFile(image, `${code}.png`), {
      caption: this.ui.qrCaption(code, tracker!.remark, true),
      parse_mode: 'HTML',
      reply_markup: this.ui.trackedQrKeyboard(tracker!),
    });
    this.ui.rememberQrMessage(
      String(ctx.chat!.id),
      code,
      sent.message_id,
      true,
    );
  }

  /**
   * 📦 under a QR. The group (or, in private, the person) tracks the code.
   * The remark comes from the message the QR answered; without one, the
   * bot asks for it.
   */
  private async trackFromQr(ctx: Context, code: string): Promise<void> {
    const existing = await this.commands.findInScope(ctx, code);
    if (existing) {
      await ctx.answerCallbackQuery({
        text: `Đã theo dõi rồi: ${existing.remark}`,
        show_alert: true,
      });
      await this.ui.refreshQrMessage(String(ctx.chat!.id), existing);
      return;
    }
    await ctx.answerCallbackQuery('Đang tạo theo dõi…');

    const original = ctx.callbackQuery?.message?.reply_to_message;
    const originalText = original?.text ?? original?.caption ?? '';
    const remark =
      this.findCodes(originalText).find((f) => f.code === code)?.remark ?? null;
    await this.commands.trackInScope(
      ctx,
      code,
      remark,
      'here',
      original?.message_id,
    );
  }
}

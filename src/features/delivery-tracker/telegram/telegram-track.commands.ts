import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Composer, Context } from 'grammy';
import { TelegramService } from '../../../core/telegram';
import { DeliveryTrackerCron } from '../delivery-tracker.cron';
import { DeliveryTrackerHelper } from '../delivery-tracker.helper';
import { DeliveryTrackerService } from '../delivery-tracker.service';
import {
  DeliveryTrackerError,
  type IBroadcastTarget,
} from '../delivery-tracker.types';
import { AccountLinkService } from '../linking/account-link.service';
import {
  CrossPlatformTrackService,
  NotifyMode,
} from '../linking/cross-platform-track.service';
import { TELEGRAM_OWNER_PREFIX } from '../notifiers/tracking-notifier';
import { DeliveryTrackerDocument } from '../schemas/delivery-tracker.schema';
import { TelegramTrackFormatter } from './telegram-track.formatter';

const REFRESH_COOLDOWN_MS = 60_000;

const HELP = [
  '📦 <b>Theo dõi đơn hàng</b> (SPX, J&amp;T, GHN, LEX)',
  '',
  '/track <code>MÃ ghi chú</code> — theo dõi một đơn',
  '   • nhiều đơn: <code>MÃ1 ghi chú; MÃ2 ghi chú</code>',
  '   • thêm <code>--discord</code> để báo về Discord, <code>--both</code> để báo cả hai nơi',
  '/list — các đơn đang theo dõi',
  '/untrack <code>MÃ</code> — bỏ theo dõi',
  '/share <code>MÃ</code> — tạo link mời người khác cùng nhận thông báo',
  '',
  '🔗 /link — liên kết với tài khoản Discord · /unlink — hủy liên kết',
  '🔳 /qr <code>on|off</code> — tự tạo mã QR khi có mã SPX trong chat',
].join('\n');

@Injectable()
export class TelegramTrackCommands implements OnModuleInit {
  private readonly logger = new Logger(TelegramTrackCommands.name);
  private readonly lastRefresh = new Map<string, number>();

  constructor(
    private readonly telegram: TelegramService,
    private readonly trackerService: DeliveryTrackerService,
    private readonly trackerHelper: DeliveryTrackerHelper,
    private readonly trackerCron: DeliveryTrackerCron,
    private readonly crossTrack: CrossPlatformTrackService,
    private readonly links: AccountLinkService,
    private readonly fmt: TelegramTrackFormatter,
  ) {}

  onModuleInit(): void {
    if (!this.telegram.enabled) return;

    const c = new Composer<Context>();
    c.command('start', (ctx) => this.start(ctx, ctx.match));
    c.command('help', (ctx) => this.html(ctx, HELP));
    c.command('track', (ctx) => this.track(ctx, ctx.match));
    c.command('untrack', (ctx) => this.untrack(ctx, ctx.match));
    c.command('list', (ctx) => this.list(ctx));
    c.command('share', (ctx) => this.share(ctx, ctx.match));
    c.command('link', (ctx) => this.link(ctx));
    c.command('unlink', (ctx) => this.unlink(ctx));

    c.callbackQuery(/^t:([iruyk]):([a-f0-9]{24})$/, (ctx) =>
      this.onTrackerButton(ctx, ctx.match[1], ctx.match[2]),
    );
    c.callbackQuery(/^t:l:(\d+)$/, (ctx) =>
      this.list(ctx, Number(ctx.match[1])),
    );
    this.telegram.use(c);

    void this.telegram
      .bot!.api.setMyCommands([
        { command: 'track', description: 'Theo dõi đơn: MÃ ghi chú' },
        { command: 'list', description: 'Các đơn đang theo dõi' },
        { command: 'untrack', description: 'Bỏ theo dõi: MÃ' },
        { command: 'share', description: 'Mời người khác cùng theo dõi: MÃ' },
        { command: 'qr', description: 'Bật/tắt tạo QR cho mã SPX: on|off' },
        { command: 'link', description: 'Liên kết tài khoản Discord' },
        { command: 'help', description: 'Hướng dẫn' },
      ])
      .catch((err) =>
        this.logger.warn(`Could not set Telegram commands: ${err}`),
      );
  }

  // ─── Helpers ──────────────────────────────────────────────────

  private ownerId(ctx: Context): string {
    return `${TELEGRAM_OWNER_PREFIX}${ctx.from!.id}`;
  }

  private html(ctx: Context, text: string, extra: object = {}) {
    return ctx.reply(text, {
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      ...extra,
    });
  }

  private errorText(err: unknown): string {
    if (err instanceof DeliveryTrackerError) {
      return err.code === 'TRACKER_EXISTS'
        ? 'Bạn đã theo dõi mã này rồi. Xem bằng /list.'
        : 'Chưa liên kết Discord. Gửi /link ở chat riêng với bot để liên kết.';
    }
    return 'Có lỗi xảy ra, thử lại sau.';
  }

  /** Owner (or linked account) of the tracker. */
  private async isOwner(ctx: Context, tracker: DeliveryTrackerDocument) {
    const ids = await this.links.identities(this.ownerId(ctx));
    return ids.includes(tracker.ownerId);
  }

  /** Owner, an approved target, or anyone in a chat that receives it. */
  private async canView(ctx: Context, tracker: DeliveryTrackerDocument) {
    const ids = await this.links.identities(this.ownerId(ctx));
    const chatId = String(ctx.chat?.id);
    return (
      ids.includes(tracker.ownerId) ||
      tracker.broadcastTargets.some(
        (t) =>
          t.status === 'approved' &&
          (ids.includes(t.userId) ||
            (t.type === 'telegram' && t.chatId === chatId)),
      )
    );
  }

  // ─── Commands ─────────────────────────────────────────────────

  private async start(ctx: Context, payload: string): Promise<void> {
    if (payload?.startsWith('w_')) {
      await this.acceptInvite(ctx, payload.slice(2));
      return;
    }
    await this.html(
      ctx,
      `👋 Chào ${this.fmt.escape(ctx.from?.first_name)}!\n\n${HELP}`,
    );
  }

  private async track(ctx: Context, input: string): Promise<void> {
    let text = input ?? '';
    let mode: NotifyMode = 'here';
    if (/(^|\s)--both\b/i.test(text)) mode = 'both';
    else if (/(^|\s)--discord\b/i.test(text)) mode = 'other';
    text = text.replace(/(^|\s)--(both|discord)\b/gi, ' ');

    const segments = this.trackerService.parseTrackInput(text);
    if (!segments.length) {
      await this.html(ctx, HELP);
      return;
    }

    const ownerId = this.ownerId(ctx);
    const here: IBroadcastTarget = {
      userId: ownerId,
      chatId: String(ctx.chat!.id),
      type: 'telegram',
      status: 'approved',
    };

    let targets: IBroadcastTarget[];
    try {
      targets = await this.crossTrack.buildTargets(ownerId, here, mode);
    } catch (err) {
      await this.html(ctx, `❌ ${this.errorText(err)}`);
      return;
    }

    for (const { code, remark } of segments) {
      const provider = this.trackerHelper.detectProvider(code);
      if (!provider) {
        await this.html(
          ctx,
          `❌ <code>${this.fmt.escape(code)}</code>: không nhận ra hãng vận chuyển (hỗ trợ SPX, J&amp;T, GHN, LEX).`,
        );
        continue;
      }
      try {
        await ctx.replyWithChatAction('typing');
        const result = await this.crossTrack.track(
          code,
          provider,
          remark,
          ownerId,
          targets,
        );
        const note =
          result.kind === 'attached'
            ? `🔗 Mã này đang được theo dõi từ tài khoản Discord đã liên kết: đã thêm ${result.added} nơi nhận thông báo.`
            : '✅ <b>Đã bắt đầu theo dõi</b>';
        await this.html(ctx, this.fmt.info(result.tracker, note), {
          reply_markup: this.fmt.trackerKeyboard(result.tracker),
        });
      } catch (err) {
        if (!(err instanceof DeliveryTrackerError)) {
          this.logger.warn(`Telegram /track ${code} failed: ${String(err)}`);
        }
        await this.html(
          ctx,
          `❌ <code>${this.fmt.escape(code)}</code>: ${this.errorText(err)}`,
        );
      }
    }
  }

  private async untrack(ctx: Context, input: string): Promise<void> {
    const code = (input ?? '').trim().split(/\s+/)[0]?.toUpperCase();
    if (!code) {
      await this.html(ctx, 'Cách dùng: /untrack <code>MÃ</code>');
      return;
    }
    const tracker = await this.trackerService.getTrackerByCodeAndOwner(
      code,
      await this.links.identities(this.ownerId(ctx)),
    );
    if (!tracker) {
      await this.html(
        ctx,
        `❌ Không tìm thấy đơn <code>${this.fmt.escape(code)}</code> của bạn.`,
      );
      return;
    }
    await this.removeTracker(tracker);
    await this.html(ctx, `✅ Đã bỏ theo dõi ${this.fmt.short(tracker)}.`);
  }

  private async list(ctx: Context, page = 0): Promise<void> {
    const trackers = await this.trackerService.getVisibleTrackers(
      await this.links.identities(this.ownerId(ctx)),
    );
    const pages = Math.max(1, Math.ceil(trackers.length / 10));
    const safePage = Math.min(Math.max(page, 0), pages - 1);
    const text = this.fmt.list(trackers, safePage);
    const reply_markup = this.fmt.listKeyboard(trackers, safePage);

    if (ctx.callbackQuery) {
      await ctx.answerCallbackQuery();
      await ctx
        .editMessageText(text, { parse_mode: 'HTML', reply_markup })
        .catch(() => undefined); // "message is not modified"
      return;
    }
    await this.html(ctx, text, { reply_markup });
  }

  private async share(ctx: Context, input: string): Promise<void> {
    const code = (input ?? '').trim().split(/\s+/)[0]?.toUpperCase();
    if (!code) {
      await this.html(ctx, 'Cách dùng: /share <code>MÃ</code>');
      return;
    }
    const tracker = await this.trackerService.getTrackerByCodeAndOwner(
      code,
      await this.links.identities(this.ownerId(ctx)),
    );
    if (!tracker || tracker.isEnded || tracker.isFailed) {
      await this.html(
        ctx,
        `❌ Không có đơn đang theo dõi <code>${this.fmt.escape(code)}</code> của bạn.`,
      );
      return;
    }
    const token = this.links.createInvite({
      trackerId: String((tracker as any)._id),
      inviterOwnerId: this.ownerId(ctx),
    });
    const me = this.telegram.bot!.botInfo.username;
    await this.html(
      ctx,
      `📨 Gửi link này cho người muốn cùng nhận thông báo ${this.fmt.short(tracker)}:\nhttps://t.me/${me}?start=w_${token}\n\nLink dùng được trong 24 giờ.`,
    );
  }

  private async acceptInvite(ctx: Context, token: string): Promise<void> {
    const invite = this.links.getInvite(token);
    const tracker = invite
      ? await this.trackerService.getTrackerById(invite.trackerId)
      : null;
    if (!tracker || tracker.isEnded || tracker.isFailed) {
      await this.html(ctx, '❌ Link mời không hợp lệ hoặc đã hết hạn.');
      return;
    }
    const userId = this.ownerId(ctx);
    const { error } = await this.trackerService.addBroadcastTarget(
      tracker.trackingCode,
      tracker.ownerId,
      {
        userId,
        chatId: String(ctx.chat!.id),
        type: 'telegram',
        status: 'approved',
      },
    );
    const note = error
      ? 'ℹ️ Bạn đã nhận thông báo của đơn này rồi.'
      : '✅ <b>Bạn sẽ nhận thông báo của đơn này</b>';
    await this.html(ctx, this.fmt.info(tracker, note), {
      reply_markup: this.fmt.trackerKeyboard(tracker),
    });
  }

  private async link(ctx: Context): Promise<void> {
    if (ctx.chat?.type !== 'private') {
      await this.html(ctx, '🔒 Gửi /link trong chat riêng với bot.');
      return;
    }
    const code = this.links.createLinkCode(String(ctx.from!.id));
    await this.html(
      ctx,
      `🔗 Trên Discord, gõ:\n<code>/delivery link code:${code}</code>\n\nMã dùng một lần, hết hạn sau 10 phút.`,
    );
  }

  private async unlink(ctx: Context): Promise<void> {
    const removed = await this.links.unlinkTelegram(String(ctx.from!.id));
    await this.html(
      ctx,
      removed
        ? '✅ Đã hủy liên kết Discord. Các nơi nhận thông báo đã đặt vẫn giữ nguyên.'
        : 'ℹ️ Chưa liên kết tài khoản Discord nào.',
    );
  }

  // ─── Buttons ──────────────────────────────────────────────────

  private async onTrackerButton(
    ctx: Context,
    action: string,
    id: string,
  ): Promise<void> {
    const tracker = await this.trackerService.getTrackerById(id);
    if (!tracker) {
      await ctx.answerCallbackQuery('Đơn này không còn được theo dõi.');
      return;
    }
    const ownerOnly = action === 'u' || action === 'y';
    const allowed = ownerOnly
      ? await this.isOwner(ctx, tracker)
      : await this.canView(ctx, tracker);
    if (!allowed) {
      await ctx.answerCallbackQuery({
        text: ownerOnly
          ? 'Chỉ người tạo đơn mới bỏ theo dõi được.'
          : 'Bạn không xem được đơn này.',
        show_alert: true,
      });
      return;
    }

    switch (action) {
      case 'i': // details: a new message, so the notification stays as it was
        await ctx.answerCallbackQuery();
        await this.html(ctx, this.fmt.info(tracker), {
          reply_markup: this.fmt.trackerKeyboard(tracker),
        });
        return;

      case 'r':
        await this.refresh(ctx, tracker);
        return;

      case 'u':
        await ctx.answerCallbackQuery();
        await ctx
          .editMessageReplyMarkup({
            reply_markup: this.fmt.confirmUntrackKeyboard(id),
          })
          .catch(() => undefined);
        return;

      case 'k':
        await ctx.answerCallbackQuery();
        await ctx
          .editMessageReplyMarkup({
            reply_markup: this.fmt.trackerKeyboard(tracker),
          })
          .catch(() => undefined);
        return;

      case 'y':
        await this.removeTracker(tracker);
        await ctx.answerCallbackQuery('Đã bỏ theo dõi.');
        await ctx
          .editMessageReplyMarkup({ reply_markup: undefined })
          .catch(() => undefined);
        await this.html(ctx, `🔕 Đã bỏ theo dõi ${this.fmt.short(tracker)}.`);
        return;
    }
  }

  private async refresh(
    ctx: Context,
    tracker: DeliveryTrackerDocument,
  ): Promise<void> {
    if (tracker.isEnded || tracker.isFailed) {
      await ctx.answerCallbackQuery('Đơn đã kết thúc.');
      return;
    }
    const key = tracker.trackingCode;
    const last = this.lastRefresh.get(key) ?? 0;
    if (Date.now() - last < REFRESH_COOLDOWN_MS) {
      await ctx.answerCallbackQuery('Vừa kiểm tra xong, đợi 1 phút nhé.');
      return;
    }
    this.lastRefresh.set(key, Date.now());
    await ctx.answerCallbackQuery('Đang kiểm tra với hãng vận chuyển…');

    const before = tracker.records.length;
    await this.trackerCron.refreshCode(tracker.trackingCode);
    const after = await this.trackerService.getTrackerById(
      String((tracker as any)._id),
    );
    // New events are pushed to every target by the cron path itself.
    if (after && after.records.length === before) {
      await this.html(
        ctx,
        `🔄 ${this.fmt.short(tracker)}: chưa có cập nhật mới.`,
      );
    }
  }

  /** Same cleanup as the Discord untrack (pending Discord invites). */
  private async removeTracker(tracker: DeliveryTrackerDocument) {
    await this.trackerHelper.cleanupPendingInvites(tracker);
    await this.trackerService.removeTracker(
      tracker.trackingCode,
      tracker.ownerId,
    );
  }
}

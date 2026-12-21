import { editRich, sendRich } from '../../../core/telegram/telegram-rich';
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
import {
  TELEGRAM_GROUP_PREFIX,
  TELEGRAM_OWNER_PREFIX,
} from '../notifiers/tracking-notifier';
import { DeliveryTrackerDocument } from '../schemas/delivery-tracker.schema';
import {
  byLastUpdate,
  TelegramTrackFormatter,
} from './telegram-track.formatter';
import { TelegramTrackerUiService } from './telegram-tracker-ui.service';

const REFRESH_COOLDOWN_MS = 60_000;

const HELP =
  '<h3>📦 Theo dõi đơn hàng</h3><p>SPX, J&amp;T, LEX</p>' +
  '<table compact>' +
  '<tr><td>/track <code>MÃ ghi chú</code></td><td>Theo dõi một đơn · nhiều đơn: <code>MÃ1 ghi chú; MÃ2 ghi chú</code></td></tr>' +
  '<tr><td>/list</td><td>Các đơn đang theo dõi (trong nhóm: đơn của nhóm)</td></tr>' +
  '<tr><td>/remark <code>MÃ ghi chú</code></td><td>Đổi ghi chú</td></tr>' +
  '<tr><td>/untrack <code>MÃ</code></td><td>Bỏ theo dõi</td></tr>' +
  '<tr><td>/share <code>MÃ</code></td><td>Link mời cùng nhận thông báo (chat riêng)</td></tr>' +
  '<tr><td>/qr <code>on|off</code></td><td>Thả mã SPX là có QR và tự theo dõi</td></tr>' +
  '<tr><td>/silent</td><td>Im lặng trung chuyển / ban đêm</td></tr>' +
  '<tr><td>/link · /unlink</td><td>Liên kết Discord</td></tr>' +
  '</table>' +
  '<details><summary>Mẹo</summary><ul>' +
  '<li>Thêm <code>--discord</code> hoặc <code>--both</code> để báo về Discord</li>' +
  '<li>Thả mã kèm <code>--notrack</code> để chỉ lấy QR</li>' +
  '<li>Trong nhóm, đơn thuộc về cả nhóm: ai cũng sửa, làm mới, bỏ theo dõi được</li>' +
  '</ul></details>';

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
    private readonly ui: TelegramTrackerUiService,
  ) {}

  onModuleInit(): void {
    if (!this.telegram.enabled) return;

    const c = new Composer<Context>();
    c.command('start', (ctx) => this.start(ctx, ctx.match));
    c.command('help', (ctx) => this.html(ctx, HELP));
    c.command('track', (ctx) => this.track(ctx, ctx.match));
    c.command('untrack', (ctx) => this.untrack(ctx, ctx.match));
    c.command('remark', (ctx) => this.remark(ctx, ctx.match));
    c.command('list', (ctx) => this.list(ctx));
    c.command('share', (ctx) => this.share(ctx, ctx.match));
    c.command('link', (ctx) => this.link(ctx));
    c.command('unlink', (ctx) => this.unlink(ctx));

    c.callbackQuery(/^t:([iruykem]):([a-f0-9]{24})$/, (ctx) =>
      this.onTrackerButton(ctx, ctx.match[1], ctx.match[2]),
    );
    c.callbackQuery(/^t:l:(\d+)$/, (ctx) =>
      this.list(ctx, Number(ctx.match[1])),
    );
    // Answers to "✏️ Ghi chú cho …?" prompts
    c.on('message:text', (ctx, next) => this.onRemarkReply(ctx, next));
    this.telegram.use(c);

    void this.telegram
      .bot!.api.setMyCommands([
        { command: 'track', description: 'Theo dõi đơn: MÃ ghi chú' },
        { command: 'list', description: 'Các đơn đang theo dõi' },
        { command: 'remark', description: 'Đổi ghi chú: MÃ ghi chú mới' },
        { command: 'untrack', description: 'Bỏ theo dõi: MÃ' },
        { command: 'share', description: 'Mời người khác cùng theo dõi: MÃ' },
        { command: 'qr', description: 'Bật/tắt tạo QR cho mã SPX: on|off' },
        {
          command: 'silent',
          description: 'Âm báo: im lặng trung chuyển / ban đêm',
        },
        { command: 'nsfw', description: 'Che ảnh NSFW trong embed: on|off' },
        { command: 'link', description: 'Liên kết tài khoản Discord' },
        {
          command: 'status',
          description: 'HoYoLAB: tình trạng daily, tuần, endgame',
        },
        { command: 'characters', description: 'HoYoLAB: nhân vật và build' },
        { command: 'hoyoroll', description: 'HoYoLAB: pity và 50/50' },
        { command: 'endgame', description: 'HoYoLAB: tiến độ endgame mùa này' },
        {
          command: 'diary',
          description: 'HoYoLAB: thu nhập tháng (số tháng tuỳ chọn)',
        },
        { command: 'remind', description: 'Nhắc việc: mai 9h đi chợ' },
        { command: 'reminders', description: 'Các nhắc việc của bạn' },
        { command: 'unremind', description: 'Xoá nhắc việc: số' },
        {
          command: 'steamfree',
          description: 'Báo game Steam miễn phí: on|off',
        },
        { command: 'help', description: 'Hướng dẫn' },
      ])
      .catch((err) =>
        this.logger.warn(`Could not set Telegram commands: ${err}`),
      );
  }

  // ─── Scope ────────────────────────────────────────────────────

  private isGroup(ctx: Context): boolean {
    return ctx.chat?.type === 'group' || ctx.chat?.type === 'supergroup';
  }

  private chatId(ctx: Context): string {
    return String(ctx.chat!.id);
  }

  /** The person: `tg:<user id>` */
  private personId(ctx: Context): string {
    return `${TELEGRAM_OWNER_PREFIX}${ctx.from!.id}`;
  }

  /** Who owns trackers made here: the group in groups, the person in private. */
  scopeOwner(ctx: Context): string {
    return this.isGroup(ctx)
      ? `${TELEGRAM_GROUP_PREFIX}${this.chatId(ctx)}`
      : this.personId(ctx);
  }

  private matchesCode(tracker: DeliveryTrackerDocument, code: string) {
    return (
      tracker.trackingCode === code ||
      tracker.providerMeta?.displayCode === code ||
      (tracker.aliasCodes ?? []).includes(code)
    );
  }

  /** Trackers visible from this chat: the group's, or the person's own. */
  private async scopeTrackers(ctx: Context) {
    if (this.isGroup(ctx)) {
      return this.trackerService.getChatTrackers(
        this.chatId(ctx),
        this.scopeOwner(ctx),
      );
    }
    return this.trackerService.getVisibleTrackers(
      await this.links.identities(this.personId(ctx)),
    );
  }

  async findInScope(ctx: Context, code: string) {
    if (this.isGroup(ctx)) {
      const trackers = await this.scopeTrackers(ctx);
      return trackers.find((t) => this.matchesCode(t, code)) ?? null;
    }
    return this.trackerService.getTrackerByCodeAndOwner(
      code,
      await this.links.identities(this.personId(ctx)),
    );
  }

  /**
   * Group: every member has the same rights on trackers of that group.
   * Private: viewing is open to targets, changing is for the owner.
   */
  private async canChange(ctx: Context, tracker: DeliveryTrackerDocument) {
    if (this.isGroup(ctx)) return this.notifiesThisChat(ctx, tracker);
    const ids = await this.links.identities(this.personId(ctx));
    return ids.includes(tracker.ownerId);
  }

  private async canView(ctx: Context, tracker: DeliveryTrackerDocument) {
    if (this.notifiesThisChat(ctx, tracker)) return true;
    const ids = await this.links.identities(this.personId(ctx));
    return (
      ids.includes(tracker.ownerId) ||
      tracker.broadcastTargets.some(
        (t) => t.status === 'approved' && ids.includes(t.userId),
      )
    );
  }

  private notifiesThisChat(ctx: Context, tracker: DeliveryTrackerDocument) {
    const chatId = this.chatId(ctx);
    return (
      tracker.ownerId === `${TELEGRAM_GROUP_PREFIX}${chatId}` ||
      tracker.broadcastTargets.some(
        (t) => t.type === 'telegram' && t.chatId === chatId,
      )
    );
  }

  // ─── Helpers ──────────────────────────────────────────────────

  /** Replies as a rich message (Bot API 10.1). */
  private html(ctx: Context, text: string, extra: object = {}) {
    return sendRich(ctx.api, ctx.chat!.id, text, {
      ...(ctx.message?.message_thread_id
        ? { message_thread_id: ctx.message.message_thread_id }
        : {}),
      ...extra,
    });
  }

  private errorText(ctx: Context, err: unknown): string {
    if (err instanceof DeliveryTrackerError) {
      if (err.code === 'TRACKER_EXISTS') {
        return this.isGroup(ctx)
          ? 'Nhóm đã theo dõi mã này rồi. Xem bằng /list.'
          : 'Bạn đã theo dõi mã này rồi. Xem bằng /list.';
      }
      return 'Chưa liên kết Discord. Gửi /link ở chat riêng với bot để liên kết.';
    }
    return 'Có lỗi xảy ra, thử lại sau.';
  }

  /**
   * Track a code for this chat's scope. Shared by /track and the QR button.
   * Asks for a remark when none was given.
   */
  async trackInScope(
    ctx: Context,
    code: string,
    remark: string | null,
    mode: NotifyMode = 'here',
    replyToMessageId?: number,
    /** No card and no remark question: the caller shows the result. */
    quiet = false,
  ): Promise<DeliveryTrackerDocument | null> {
    const owner = this.scopeOwner(ctx);
    const here: IBroadcastTarget = {
      userId: owner,
      chatId: this.chatId(ctx),
      type: 'telegram',
      status: 'approved',
    };
    const provider = this.trackerHelper.detectProvider(code);
    if (!provider) {
      await this.html(
        ctx,
        `❌ <code>${this.fmt.escape(code)}</code>: không nhận ra hãng vận chuyển (hỗ trợ SPX, J&amp;T, LEX).`,
      );
      return null;
    }
    try {
      if (!quiet) await ctx.replyWithChatAction('typing');
      // Notifying "my Discord" belongs to the person, even in a group.
      const targets = await this.crossTrack.buildTargets(
        this.personId(ctx),
        here,
        mode,
      );
      const result = await this.crossTrack.track(
        code,
        provider,
        remark || code,
        owner,
        targets,
      );
      if (quiet) return result.tracker;
      const who = this.isGroup(ctx)
        ? ` (bởi ${this.fmt.escape(ctx.from?.first_name)})`
        : '';
      const note =
        result.kind === 'attached'
          ? `🔗 Mã này đang được theo dõi từ tài khoản Discord đã liên kết: đã thêm ${result.added} nơi nhận thông báo.`
          : `✅ <b>Đã bắt đầu theo dõi</b>${who}`;
      await this.html(ctx, this.fmt.info(result.tracker, note), {
        reply_markup: this.fmt.trackerKeyboard(result.tracker),
      });
      await this.ui.refreshQrMessage(this.chatId(ctx), result.tracker);
      if (result.kind === 'created' && !remark) {
        await this.ui.askRemark(
          this.chatId(ctx),
          result.tracker,
          ctx.from,
          replyToMessageId,
        );
      }
      return result.tracker;
    } catch (err) {
      if (!(err instanceof DeliveryTrackerError)) {
        this.logger.warn(`Telegram track ${code} failed: ${String(err)}`);
      }
      await this.html(
        ctx,
        `❌ <code>${this.fmt.escape(code)}</code>: ${this.errorText(ctx, err)}`,
      );
      return null;
    }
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
    for (const { code, remark } of segments) {
      // parseTrackInput uses the code as remark when none is given
      const given = remark && remark !== code ? remark : null;
      await this.trackInScope(ctx, code, given, mode, ctx.message?.message_id);
    }
  }

  private async untrack(ctx: Context, input: string): Promise<void> {
    const code = (input ?? '').trim().split(/\s+/)[0]?.toUpperCase();
    if (!code) {
      await this.html(ctx, 'Cách dùng: /untrack <code>MÃ</code>');
      return;
    }
    const tracker = await this.findInScope(ctx, code);
    if (!tracker || !(await this.canChange(ctx, tracker))) {
      await this.html(
        ctx,
        `❌ Không tìm thấy đơn <code>${this.fmt.escape(code)}</code>${this.isGroup(ctx) ? ' của nhóm' : ' của bạn'}.`,
      );
      return;
    }
    await this.untrackInScope(ctx, tracker);
    await this.html(ctx, `✅ Đã bỏ theo dõi ${this.fmt.short(tracker)}.`);
  }

  private async remark(ctx: Context, input: string): Promise<void> {
    const [rawCode, ...rest] = (input ?? '').trim().split(/\s+/);
    const code = rawCode?.toUpperCase();
    if (!code) {
      await this.html(ctx, 'Cách dùng: /remark <code>MÃ ghi chú mới</code>');
      return;
    }
    const tracker = await this.findInScope(ctx, code);
    if (!tracker || !(await this.canChange(ctx, tracker))) {
      await this.html(
        ctx,
        `❌ Không tìm thấy đơn <code>${this.fmt.escape(code)}</code>.`,
      );
      return;
    }
    const remark = this.ui.parseRemarkReply(rest.join(' '));
    if (!remark) {
      await this.ui.askRemark(
        this.chatId(ctx),
        tracker,
        ctx.from,
        ctx.message?.message_id,
      );
      return;
    }
    const updated = await this.ui.setRemark(tracker, remark, this.chatId(ctx));
    await this.html(ctx, `📝 Đã đổi ghi chú: ${this.fmt.short(updated)}`);
  }

  private async onRemarkReply(ctx: Context, next: () => Promise<void>) {
    const msg = ctx.message!;
    const repliedId = msg.reply_to_message?.message_id;
    const trackerId =
      repliedId !== undefined
        ? this.ui.promptFor(this.chatId(ctx), repliedId)
        : null;
    if (!trackerId || msg.text?.startsWith('/')) return next();

    const tracker = await this.trackerService.getTrackerById(trackerId);
    if (!tracker || !(await this.canChange(ctx, tracker))) return next();

    await this.ui.closePrompt(this.chatId(ctx), repliedId!);
    const remark = this.ui.parseRemarkReply(msg.text ?? '');
    if (!remark) {
      await this.html(ctx, `👌 Giữ nguyên ghi chú ${this.fmt.short(tracker)}.`);
      return;
    }
    const updated = await this.ui.setRemark(tracker, remark, this.chatId(ctx));
    await this.html(ctx, `📝 Đã đặt ghi chú: ${this.fmt.short(updated)}`, {
      reply_parameters: {
        message_id: msg.message_id,
        allow_sending_without_reply: true,
      },
    });
  }

  private async list(ctx: Context, page = 0): Promise<void> {
    const trackers = (await this.scopeTrackers(ctx)).sort(byLastUpdate);
    const pages = Math.max(1, Math.ceil(trackers.length / 10));
    const safePage = Math.min(Math.max(page, 0), pages - 1);
    const text = this.fmt.list(trackers, safePage, this.isGroup(ctx));
    const reply_markup = this.fmt.listKeyboard(trackers, safePage);

    if (ctx.callbackQuery) {
      await ctx.answerCallbackQuery();
      const msg = ctx.callbackQuery.message;
      if (msg) {
        await editRich(ctx.api, msg.chat.id, msg.message_id, text, {
          reply_markup,
        }).catch(() => undefined); // "message is not modified"
      }
      return;
    }
    await this.html(ctx, text, { reply_markup });
  }

  private async share(ctx: Context, input: string): Promise<void> {
    if (this.isGroup(ctx)) {
      await this.html(
        ctx,
        '👥 Đơn của nhóm đã báo cho cả nhóm. /share dùng trong chat riêng với bot.',
      );
      return;
    }
    const code = (input ?? '').trim().split(/\s+/)[0]?.toUpperCase();
    if (!code) {
      await this.html(ctx, 'Cách dùng: /share <code>MÃ</code>');
      return;
    }
    const tracker = await this.findInScope(ctx, code);
    if (!tracker || tracker.isEnded || tracker.isFailed) {
      await this.html(
        ctx,
        `❌ Không có đơn đang theo dõi <code>${this.fmt.escape(code)}</code> của bạn.`,
      );
      return;
    }
    const token = this.links.createInvite({
      trackerId: String((tracker as any)._id),
      inviterOwnerId: this.personId(ctx),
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
    const { error } = await this.trackerService.addBroadcastTarget(
      tracker.trackingCode,
      tracker.ownerId,
      {
        userId: this.personId(ctx),
        chatId: this.chatId(ctx),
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
    const changes = action === 'u' || action === 'y' || action === 'e';
    const allowed = changes
      ? await this.canChange(ctx, tracker)
      : await this.canView(ctx, tracker);
    if (!allowed) {
      await ctx.answerCallbackQuery({
        text: changes
          ? 'Chỉ người tạo đơn mới thay đổi được.'
          : 'Bạn không xem được đơn này.',
        show_alert: true,
      });
      return;
    }

    switch (action) {
      case 'i': // details: a new message, so the notification stays compact
        await ctx.answerCallbackQuery();
        await this.html(ctx, this.fmt.info(tracker), {
          reply_markup: this.fmt.trackerKeyboard(tracker),
        });
        return;

      case 'r':
        await this.refresh(ctx, tracker);
        return;

      case 'e':
        await ctx.answerCallbackQuery();
        await this.ui.askRemark(
          this.chatId(ctx),
          tracker,
          ctx.from,
          ctx.callbackQuery?.message?.message_id,
        );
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

      case 'm':
        await this.trackerService.mutePickupReminder(id);
        await ctx.answerCallbackQuery('Đã tắt nhắc chưa lấy hàng cho đơn này.');
        await ctx
          .editMessageReplyMarkup({ reply_markup: undefined })
          .catch(() => undefined);
        return;

      case 'y':
        await this.untrackInScope(ctx, tracker);
        await ctx.answerCallbackQuery('Đã bỏ theo dõi.');
        await ctx
          .editMessageReplyMarkup({ reply_markup: undefined })
          .catch(() => undefined);
        await this.html(
          ctx,
          `🔕 ${this.fmt.escape(ctx.from?.first_name)} đã bỏ theo dõi ${this.fmt.short(tracker)}.`,
        );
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

  /**
   * In a group, a tracker someone owns personally only stops notifying this
   * group; the group's own trackers (and anything in private) are deleted.
   */
  private async untrackInScope(
    ctx: Context,
    tracker: DeliveryTrackerDocument,
  ): Promise<void> {
    const ids = await this.links.identities(this.personId(ctx));
    const removeWhole =
      !this.isGroup(ctx) ||
      tracker.ownerId === this.scopeOwner(ctx) ||
      ids.includes(tracker.ownerId);
    if (!removeWhole) {
      await this.trackerService.removeTelegramChatTarget(
        tracker.trackingCode,
        tracker.ownerId,
        this.chatId(ctx),
      );
      return;
    }
    await this.trackerHelper.cleanupPendingInvites(tracker);
    await this.trackerService.removeTracker(
      tracker.trackingCode,
      tracker.ownerId,
    );
  }
}

import { sendRich } from './telegram-rich';
import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Bot, Composer, Context, GrammyError, InlineKeyboard } from 'grammy';
import type { ChatMember, Update, User } from 'grammy/types';
import { Model } from 'mongoose';
import { TelegramGroup, TelegramGroupDocument } from './telegram-group.schema';
import {
  TelegramUser,
  TelegramUserDocument,
  TelegramUserStatus,
} from './telegram-user.schema';

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Messages held per pending user, and for how long. */
const HELD_PER_USER = 5;
const HELD_TTL_MS = 24 * 60 * 60 * 1000;

const describe = (u: Pick<TelegramUser, 'userId' | 'username' | 'name'>) =>
  `${escapeHtml(u.name || '(no name)')}${u.username ? ` @${escapeHtml(u.username)}` : ''} · <code>${u.userId}</code>`;

/**
 * Owns the single grammY bot. Features register their handlers with `use()`
 * in onModuleInit. Without TELEGRAM_BOT_TOKEN the bot is disabled.
 *
 * Access: TELEGRAM_OWNER_ID always may use the bot. Anyone else who writes
 * to it in private becomes a pending request in MongoDB (TelegramUsers); the
 * owner gets Approve / Block buttons and can manage everyone with /users.
 *
 * In groups, strangers are ignored unless a message is something the bot
 * would act on (a command, or text a feature claims via `addTrigger`). That
 * message is held and the owner gets one request; on approval the held
 * messages are processed as if they had just arrived.
 *
 * Groups the owner added the bot to (or ran /trust in) are trusted: every
 * member may use the bot there, approved or not. Private chats still need
 * approval.
 */
export const PIN_RIGHT_HINT =
  '<aside>📌 Để bot hoạt động đầy đủ (ghim mã QR chờ lấy hàng), chủ nhóm hãy ' +
  'thêm bot làm <b>quản trị viên</b> với quyền <b>Ghim tin nhắn</b>.</aside>';

/** Admin with the pin right (the creator always has it). */
function canPin(member: ChatMember): boolean {
  if (member.status === 'creator') return true;
  return member.status === 'administrator' && !!member.can_pin_messages;
}

@Injectable()
export class TelegramService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(TelegramService.name);
  readonly bot: Bot | null;
  private readonly ownerId: string | null;
  /** userId → status, so ordinary messages don't hit MongoDB. */
  private readonly statusCache = new Map<string, TelegramUserStatus | null>();
  /** chatId → trusted group? */
  private readonly trustCache = new Map<string, boolean>();
  private stopped = false;
  /** Feature checks: does this text ask the bot for something? */
  private readonly triggers: ((text: string) => boolean)[] = [];
  /** userId → updates held until the owner approves (in memory). */
  private readonly held = new Map<string, { update: Update; at: number }[]>();
  /**
   * Feature handlers go here, not on the bot: polling starts in
   * onModuleInit, and grammY refuses bot.use() once updates are being
   * handled. A Composer has no such lock, so late registration is safe.
   */
  private readonly features = new Composer<Context>();

  constructor(
    config: ConfigService,
    @InjectModel(TelegramUser.name)
    private readonly userModel: Model<TelegramUserDocument>,
    @InjectModel(TelegramGroup.name)
    private readonly groupModel: Model<TelegramGroupDocument>,
  ) {
    const token =
      config.get<string>('TELEGRAM_BOT_TOKEN') ||
      config.get<string>('TELEGRAM_BOT_API');
    this.ownerId = config.get<string>('TELEGRAM_OWNER_ID')?.trim() || null;
    this.bot = token ? new Bot(token) : null;

    if (!this.bot) {
      this.logger.log(
        'TELEGRAM_BOT_TOKEN / TELEGRAM_BOT_API not set, Telegram bot disabled.',
      );
      return;
    }
    if (!this.ownerId) {
      this.logger.warn(
        'TELEGRAM_OWNER_ID not set: nobody can approve Telegram users.',
      );
    }

    // Access control first, so no feature handler sees strangers' updates.
    this.bot.use(this.accessComposer());
    this.bot.use(this.features);

    this.bot.catch((err) => {
      this.logger.error(
        `Error handling Telegram update ${err.ctx.update.update_id}: ${err.error instanceof Error ? err.error.message : String(err.error)}`,
      );
    });
  }

  get enabled(): boolean {
    return this.bot !== null;
  }

  /** Register a feature's handlers. No-op when the bot is disabled. */
  use(composer: Composer<Context>): void {
    if (this.bot) this.features.use(composer);
  }

  /**
   * Let group messages from users awaiting approval be held when this
   * returns true for their text (commands always count).
   */
  addTrigger(trigger: (text: string) => boolean): void {
    this.triggers.push(trigger);
  }

  private isTrigger(ctx: Context): boolean {
    const text = ctx.message?.text ?? ctx.message?.caption ?? '';
    if (!text) return false;
    if (text.startsWith('/')) return true;
    return this.triggers.some((t) => {
      try {
        return t(text);
      } catch {
        return false;
      }
    });
  }

  private hold(userId: string, update: Update): void {
    const now = Date.now();
    const list = (this.held.get(userId) ?? []).filter(
      (h) => now - h.at < HELD_TTL_MS,
    );
    list.push({ update, at: now });
    this.held.set(userId, list.slice(-HELD_PER_USER));
  }

  /** Process a newly approved user's held messages, oldest first. */
  private async releaseHeld(userId: string): Promise<number> {
    const list = (this.held.get(userId) ?? []).filter(
      (h) => Date.now() - h.at < HELD_TTL_MS,
    );
    this.held.delete(userId);
    for (const { update } of list) {
      await this.bot!.handleUpdate(update).catch((err) =>
        this.logger.warn(
          `Held Telegram update ${update.update_id} failed: ${String(err)}`,
        ),
      );
    }
    return list.length;
  }

  /**
   * Start polling once this module is up, without waiting for the other
   * bootstrap hooks: a slow Discord login must not keep Telegram offline.
   * Feature handlers register in their own onModuleInit right after, well
   * before the first update arrives (getMe goes over the network first).
   */
  onModuleInit(): void {
    if (this.bot) void this.startPolling(this.bot);
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopped = true;
    await this.bot?.stop();
  }

  // ---- access control ----------------------------------------------------

  private isOwner(id: number | string | undefined): boolean {
    return !!this.ownerId && String(id) === this.ownerId;
  }

  private async getStatus(userId: string): Promise<TelegramUserStatus | null> {
    if (this.statusCache.has(userId)) return this.statusCache.get(userId)!;
    const doc = await this.userModel.findOne({ userId }).lean();
    const status = doc?.status ?? null;
    this.statusCache.set(userId, status);
    return status;
  }

  private async isTrustedGroup(chatId: string): Promise<boolean> {
    if (this.trustCache.has(chatId)) return this.trustCache.get(chatId)!;
    const doc = await this.groupModel.findOne({ chatId }).lean();
    const trusted = !!doc?.trusted;
    this.trustCache.set(chatId, trusted);
    return trusted;
  }

  private async setTrusted(
    chatId: string,
    trusted: boolean,
    extra: Partial<Pick<TelegramGroup, 'title' | 'addedBy'>> = {},
  ): Promise<void> {
    await this.groupModel.updateOne(
      { chatId },
      { $set: { trusted, ...extra } },
      { upsert: true },
    );
    this.trustCache.set(chatId, trusted);
  }

  /**
   * The bot was added to or removed from a group. Added by the owner: the
   * group is trusted. Added by someone else, or removed: not trusted.
   */
  private async onMyChatMember(ctx: Context): Promise<void> {
    const update = ctx.myChatMember!;
    if (update.chat.type === 'private' || update.chat.type === 'channel')
      return;
    const chatId = String(update.chat.id);
    const isIn = ['member', 'administrator', 'restricted'].includes(
      update.new_chat_member.status,
    );
    const wasIn = ['member', 'administrator', 'restricted'].includes(
      update.old_chat_member.status,
    );
    const title = update.chat.title ?? '';
    if (!isIn) {
      await this.setTrusted(chatId, false, { title });
    } else if (!wasIn) {
      const byOwner = this.isOwner(update.from.id);
      await this.setTrusted(chatId, byOwner, {
        title,
        addedBy: String(update.from.id),
      });
      this.logger.log(
        `Added to Telegram group ${chatId} (${title}) by ${update.from.id}${byOwner ? ': trusted' : ''}.`,
      );
    }
    // Added without the pin right, or lost it: say how to fix it.
    const lostPin = !wasIn || canPin(update.old_chat_member);
    if (isIn && lostPin && !canPin(update.new_chat_member)) {
      await sendRich(ctx.api, chatId, PIN_RIGHT_HINT).catch((err) =>
        this.logger.debug(`Pin hint not sent to ${chatId}: ${String(err)}`),
      );
    }
  }

  private async setStatus(
    userId: string,
    status: TelegramUserStatus,
  ): Promise<TelegramUserDocument | null> {
    const doc = await this.userModel.findOneAndUpdate(
      { userId },
      { status },
      { new: true },
    );
    if (doc) this.statusCache.set(userId, status);
    return doc;
  }

  private accessComposer(): Composer<Context> {
    const c = new Composer<Context>();

    // Bot added to / removed from groups, whoever did it.
    c.on('my_chat_member', async (ctx, next) => {
      await this.onMyChatMember(ctx);
      return next();
    });
    // A group upgraded to a supergroup keeps its trust under the new id.
    c.on('message:migrate_to_chat_id', async (ctx, next) => {
      const from = String(ctx.chat.id);
      if (await this.isTrustedGroup(from)) {
        await this.setTrusted(String(ctx.message.migrate_to_chat_id), true, {
          title: 'title' in ctx.chat ? (ctx.chat.title ?? '') : '',
        });
      }
      return next();
    });

    c.use(async (ctx, next) => {
      const from = ctx.from;
      if (!from || this.isOwner(from.id)) return next();
      const chat = ctx.chat;
      if (
        chat &&
        (chat.type === 'group' || chat.type === 'supergroup') &&
        (await this.isTrustedGroup(String(chat.id)))
      ) {
        return next();
      }
      const userId = String(from.id);
      const status = await this.getStatus(userId);
      if (status === 'approved') return next();

      if (ctx.callbackQuery) {
        await ctx
          .answerCallbackQuery('⛔ Bạn chưa được duyệt dùng bot này.')
          .catch(() => undefined);
        return;
      }
      if (!ctx.message || status === 'blocked') return;

      // Groups: stay quiet. A message meant for the bot is held and the
      // owner asked once; anything else is ignored.
      if (ctx.chat?.type !== 'private') {
        if (!this.isTrigger(ctx)) return;
        this.hold(userId, ctx.update);
        if (status !== 'pending') await this.requestAccess(ctx, from, true);
        return;
      }

      if (status === 'pending') {
        await ctx
          .reply('⏳ Yêu cầu của bạn đang chờ chủ bot duyệt.')
          .catch(() => undefined);
        return;
      }
      await this.requestAccess(ctx, from);
    });

    // Owner only from here on (everyone else was stopped above or approved).
    const owner = c.filter((ctx) => this.isOwner(ctx.from?.id));
    owner.callbackQuery(/^tgu:(a|b):(\d+)$/, async (ctx) => {
      const [, action, userId] = ctx.match;
      const status = action === 'a' ? 'approved' : 'blocked';
      const doc = await this.setStatus(userId, status);
      if (!doc) {
        await ctx.answerCallbackQuery('Không tìm thấy user.');
        return;
      }
      await ctx.answerCallbackQuery(
        status === 'approved' ? '✅ Đã duyệt' : '⛔ Đã chặn',
      );
      await ctx
        .editMessageText(
          `${status === 'approved' ? '✅ Đã duyệt' : '⛔ Đã chặn'}: ${describe(doc)}`,
          { parse_mode: 'HTML' },
        )
        .catch(() => undefined);
      if (status === 'approved') {
        await ctx.api
          .sendMessage(userId, '✅ Bạn đã được duyệt, giờ có thể dùng bot.')
          .catch(() => undefined);
        const released = await this.releaseHeld(userId);
        if (released) {
          await ctx
            .reply(`▶️ Đã xử lý ${released} tin nhắn đang chờ của người này.`)
            .catch(() => undefined);
        }
      } else {
        this.held.delete(userId);
      }
    });
    owner.command('users', (ctx) => this.listUsers(ctx));
    owner.command(['trust', 'untrust'], async (ctx) => {
      if (ctx.chat.type !== 'group' && ctx.chat.type !== 'supergroup') {
        await ctx.reply('Dùng lệnh này trong nhóm.');
        return;
      }
      const trusted = ctx.message?.text?.startsWith('/trust') ?? false;
      await this.setTrusted(String(ctx.chat.id), trusted, {
        title: ctx.chat.title ?? '',
      });
      await ctx.reply(
        trusted
          ? '✅ Mọi thành viên nhóm này dùng được bot mà không cần duyệt.'
          : '🔒 Thành viên nhóm này lại cần chủ bot duyệt mới dùng được bot.',
      );
    });

    return c;
  }

  private async requestAccess(
    ctx: Context,
    from: User,
    inGroup = false,
  ): Promise<void> {
    const user = {
      userId: String(from.id),
      username: from.username ?? null,
      name: [from.first_name, from.last_name].filter(Boolean).join(' '),
    };
    await this.userModel.updateOne(
      { userId: user.userId },
      { $setOnInsert: { ...user, status: 'pending' } },
      { upsert: true },
    );
    this.statusCache.set(user.userId, 'pending');

    if (!inGroup) {
      await sendRich(
        ctx.api,
        ctx.chat!.id,
        `<aside>🔒 Bot này cần <b>chủ bot duyệt</b> trước khi dùng.<br/>Đã gửi yêu cầu, ID của bạn: <code>${user.userId}</code></aside>`,
      ).catch(() => undefined);
    }
    if (!this.ownerId) return;
    const text = ctx.message?.text ?? ctx.message?.caption ?? '';
    const where =
      inGroup && ctx.chat && 'title' in ctx.chat
        ? `
Nhóm: <b>${escapeHtml(ctx.chat.title ?? '')}</b>
Tin nhắn (đang chờ, duyệt là bot xử lý tiếp):
<blockquote>${escapeHtml(text.slice(0, 300))}</blockquote>`
        : '';
    await ctx.api
      .sendMessage(
        this.ownerId,
        `🆕 Yêu cầu dùng bot: ${describe(user)}${where}`,
        {
          parse_mode: 'HTML',
          reply_markup: new InlineKeyboard()
            .text('✅ Duyệt', `tgu:a:${user.userId}`)
            .text('⛔ Chặn', `tgu:b:${user.userId}`),
        },
      )
      .catch((err) =>
        this.logger.warn(`Could not notify Telegram owner: ${String(err)}`),
      );
  }

  /** /users: every known user with a button to flip their access. */
  private async listUsers(ctx: Context): Promise<void> {
    const users = await this.userModel
      .find()
      .sort({ status: 1, updatedAt: -1 })
      .limit(50)
      .lean();
    if (!users.length) {
      await ctx.reply('Chưa có ai xin dùng bot.');
      return;
    }
    const icon = { approved: '✅', pending: '⏳', blocked: '⛔' } as const;
    const kb = new InlineKeyboard();
    for (const u of users) {
      const label = `${u.name || u.username || u.userId}`.slice(0, 24);
      if (u.status !== 'approved') kb.text(`✅ ${label}`, `tgu:a:${u.userId}`);
      if (u.status !== 'blocked') kb.text(`⛔ ${label}`, `tgu:b:${u.userId}`);
      kb.row();
    }
    await ctx.reply(
      users.map((u) => `${icon[u.status]} ${describe(u)}`).join('\n'),
      { parse_mode: 'HTML', reply_markup: kb },
    );
  }

  // ---- polling -----------------------------------------------------------

  /**
   * Long polling. During a deploy the old instance may still be polling,
   * which makes Telegram answer 409 Conflict: wait and try again.
   */
  private async startPolling(bot: Bot): Promise<void> {
    while (!this.stopped) {
      try {
        await bot.start({
          drop_pending_updates: false,
          onStart: (me) =>
            this.logger.log(`Telegram bot @${me.username} is polling.`),
        });
        return; // stop() was called
      } catch (err) {
        if (this.stopped) return;
        const conflict = err instanceof GrammyError && err.error_code === 409;
        this.logger.warn(
          `Telegram polling stopped (${conflict ? 'another instance is polling' : String(err)}), retrying in 10s.`,
        );
        await new Promise((r) => setTimeout(r, 10_000));
      }
    }
  }
}

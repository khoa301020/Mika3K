import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Bot, Composer, Context, GrammyError, InlineKeyboard } from 'grammy';
import type { User } from 'grammy/types';
import { Model } from 'mongoose';
import {
  TelegramUser,
  TelegramUserDocument,
  TelegramUserStatus,
} from './telegram-user.schema';

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const describe = (u: Pick<TelegramUser, 'userId' | 'username' | 'name'>) =>
  `${escapeHtml(u.name || '(no name)')}${u.username ? ` @${escapeHtml(u.username)}` : ''} · <code>${u.userId}</code>`;

/**
 * Owns the single grammY bot. Features register their handlers with `use()`
 * in onModuleInit. Without TELEGRAM_BOT_TOKEN the bot is disabled.
 *
 * Access: TELEGRAM_OWNER_ID always may use the bot. Anyone else who writes
 * to it in private becomes a pending request in MongoDB (TelegramUsers); the
 * owner gets Approve / Block buttons and can manage everyone with /users.
 */
@Injectable()
export class TelegramService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(TelegramService.name);
  readonly bot: Bot | null;
  private readonly ownerId: string | null;
  /** userId → status, so ordinary messages don't hit MongoDB. */
  private readonly statusCache = new Map<string, TelegramUserStatus | null>();
  private stopped = false;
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

    c.use(async (ctx, next) => {
      const from = ctx.from;
      if (!from || this.isOwner(from.id)) return next();
      const userId = String(from.id);
      const status = await this.getStatus(userId);
      if (status === 'approved') return next();

      if (ctx.callbackQuery) {
        await ctx
          .answerCallbackQuery('⛔ Bạn chưa được duyệt dùng bot này.')
          .catch(() => undefined);
        return;
      }
      // Groups and blocked users: ignore silently.
      if (!ctx.message || ctx.chat?.type !== 'private' || status === 'blocked')
        return;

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
      }
    });
    owner.command('users', (ctx) => this.listUsers(ctx));

    return c;
  }

  private async requestAccess(ctx: Context, from: User): Promise<void> {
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

    await ctx
      .reply(
        `🔒 Bot này cần chủ bot duyệt. Đã gửi yêu cầu, ID của bạn: <code>${user.userId}</code>`,
        { parse_mode: 'HTML' },
      )
      .catch(() => undefined);
    if (!this.ownerId) return;
    await ctx.api
      .sendMessage(this.ownerId, `🆕 Yêu cầu dùng bot: ${describe(user)}`, {
        parse_mode: 'HTML',
        reply_markup: new InlineKeyboard()
          .text('✅ Duyệt', `tgu:a:${user.userId}`)
          .text('⛔ Chặn', `tgu:b:${user.userId}`),
      })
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

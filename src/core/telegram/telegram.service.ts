import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Bot, Composer, Context, GrammyError } from 'grammy';

/**
 * Owns the single grammY bot. Features register their handlers with `use()`
 * in onModuleInit; polling starts once every module is initialised.
 * Without TELEGRAM_BOT_TOKEN the bot is disabled and `bot` stays null.
 */
@Injectable()
export class TelegramService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(TelegramService.name);
  readonly bot: Bot | null;
  private readonly allowedUserIds: Set<string>;
  private stopped = false;

  constructor(config: ConfigService) {
    const token =
      config.get<string>('TELEGRAM_BOT_TOKEN') ||
      config.get<string>('TELEGRAM_BOT_API');
    this.bot = token ? new Bot(token) : null;
    this.allowedUserIds = new Set(
      (config.get<string>('TELEGRAM_ALLOWED_USER_IDS') ?? '')
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean),
    );

    if (!this.bot) {
      this.logger.log(
        'TELEGRAM_BOT_TOKEN / TELEGRAM_BOT_API not set, Telegram bot disabled.',
      );
      return;
    }

    // Allow-list first, so no feature handler sees strangers' updates.
    if (this.allowedUserIds.size) {
      this.bot.use(async (ctx, next) => {
        if (ctx.from && this.allowedUserIds.has(String(ctx.from.id))) {
          return next();
        }
        // Groups: ignore strangers silently, or every message would get a reply.
        if (ctx.message && ctx.chat?.type === 'private') {
          await ctx.reply('⛔ Bot này là bot riêng tư.').catch(() => undefined);
        } else if (ctx.callbackQuery) {
          await ctx
            .answerCallbackQuery('⛔ Bạn không có quyền dùng bot này.')
            .catch(() => undefined);
        }
      });
    }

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
    this.bot?.use(composer);
  }

  onApplicationBootstrap(): void {
    if (!this.bot) return;
    void this.startPolling(this.bot);
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopped = true;
    await this.bot?.stop();
  }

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

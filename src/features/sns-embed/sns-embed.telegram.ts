import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Composer, Context, InputMediaBuilder } from 'grammy';
import { TelegramService } from '../../core/telegram';
import { PixivProvider } from '../pixiv/pixiv.provider';
import { findSnsLinks, SNS_PROVIDERS } from './providers';
import { SnsEmbedConstants } from './sns-embed.constants';
import { SnsEmbedService } from './sns-embed.service';
import { snsTelegramView, SnsTelegramView } from './sns-embed.telegram.view';

/** Every platform the Discord side handles, pixiv included. */
const TELEGRAM_PROVIDERS = [...SNS_PROVIDERS, PixivProvider];

/**
 * Telegram: a message with a supported link (Twitter/X, TikTok, Reddit,
 * Bluesky, Bilibili, Threads, HoYoLAB, pixiv) gets a reply with the post's
 * text, stats and media. Works in private chats and groups (in groups the
 * bot needs privacy mode off, or admin rights, to see ordinary messages).
 */
@Injectable()
export class SnsEmbedTelegramHandler implements OnModuleInit {
  private readonly logger = new Logger(SnsEmbedTelegramHandler.name);

  constructor(
    private readonly telegram: TelegramService,
    private readonly sns: SnsEmbedService,
  ) {}

  onModuleInit(): void {
    if (!this.telegram.enabled) return;
    const c = new Composer<Context>();
    c.on(['message:text', 'message:caption'], async (ctx, next) => {
      const text = ctx.message.text ?? ctx.message.caption ?? '';
      if (text.startsWith('/')) return next();
      const links = findSnsLinks(text, TELEGRAM_PROVIDERS).slice(
        0,
        SnsEmbedConstants.MAX_LINKS_PER_MESSAGE,
      );
      if (!links.length) return next();

      await ctx.replyWithChatAction('typing').catch(() => undefined);
      for (const link of links) {
        const data = await this.sns.resolve(link);
        if (!data) continue;
        await this.send(ctx, ctx.message.message_id, snsTelegramView(data));
      }
    });
    this.telegram.use(c);
  }

  /** Album / photo / video with the caption; text alone if Telegram can't fetch the media. */
  async send(
    ctx: Context,
    messageId: number,
    view: SnsTelegramView,
  ): Promise<void> {
    const reply_parameters = { message_id: messageId };
    const common = { parse_mode: 'HTML' as const, reply_parameters };
    const has_spoiler = view.spoiler;
    try {
      if (view.media.length === 1) {
        const [m] = view.media;
        if (m.type === 'video')
          await ctx.replyWithVideo(m.url, {
            ...common,
            caption: view.text,
            has_spoiler,
          });
        else
          await ctx.replyWithPhoto(m.url, {
            ...common,
            caption: view.text,
            has_spoiler,
          });
        return;
      }
      if (view.media.length > 1) {
        await ctx.replyWithMediaGroup(
          view.media.map((m, i) => {
            const opts =
              i === 0
                ? {
                    caption: view.text,
                    parse_mode: 'HTML' as const,
                    has_spoiler,
                  }
                : { has_spoiler };
            return m.type === 'video'
              ? InputMediaBuilder.video(m.url, opts)
              : InputMediaBuilder.photo(m.url, opts);
          }),
          { reply_parameters },
        );
        return;
      }
    } catch (err) {
      // Telegram fetches media by URL itself (20 MB cap, some hosts refuse):
      // fall back to the text with the links.
      this.logger.warn(`Telegram media send failed: ${String(err)}`);
    }
    await ctx
      .reply(view.text, {
        ...common,
        // Preview the post, not the first link (often the author's page).
        link_preview_options: view.spoiler
          ? { is_disabled: true }
          : { url: view.url },
      })
      .catch((err) => this.logger.error(`Could not send SNS embed: ${err}`));
  }
}

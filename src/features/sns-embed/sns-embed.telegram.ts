import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Composer, Context, InputMediaBuilder } from 'grammy';
import { TelegramService } from '../../core/telegram';
import { PixivProvider } from '../pixiv/pixiv.provider';
import { findSnsLinks, SNS_PROVIDERS } from './providers';
import { SnsEmbedConstants } from './sns-embed.constants';
import { SnsEmbedService } from './sns-embed.service';
import { SnsTelegramSettingsService } from './sns-embed.telegram-settings';
import { snsTelegramRich } from './sns-embed.telegram.rich';
import { IFxEmbed } from './types';
import {
  snsTelegramView,
  SnsTelegramView,
  TG_MEDIA_GROUP_MAX,
} from './sns-embed.telegram.view';

/**
 * Split into albums of at most 10, in order. An album needs 2+ items, so a
 * lone last item borrows one from the batch before (11 → 9 + 2).
 */
export function albumBatches<T>(items: T[], size = TG_MEDIA_GROUP_MAX): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size)
    out.push(items.slice(i, i + size));
  const last = out[out.length - 1];
  if (out.length > 1 && last.length === 1)
    last.unshift(out[out.length - 2].pop()!);
  return out;
}

/** Every platform the Discord side handles, pixiv included. */
const TELEGRAM_PROVIDERS = [...SNS_PROVIDERS, PixivProvider];

/** Bot API cap for media sent by URL. */
const TG_URL_VIDEO_MAX_BYTES = 20 * 1024 * 1024;
const ALBUM_ATTEMPTS = 3;
const ALBUM_RETRY_DELAY_S = 3;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** "Xem album" callback: which link of the original message (0-based). */
const CB_ALBUM = 'sns:album:';

/**
 * Telegram: a message with a supported link (Twitter/X, TikTok, Reddit,
 * Bluesky, Bilibili, Threads, HoYoLAB, pixiv) gets a reply card: first
 * media with the text, stats as copy buttons, "Mở trên …", and "Xem album"
 * when the post has more media. Works in private chats and groups (in
 * groups the bot needs privacy mode off, or admin rights, to see ordinary
 * messages).
 */
@Injectable()
export class SnsEmbedTelegramHandler implements OnModuleInit {
  private readonly logger = new Logger(SnsEmbedTelegramHandler.name);

  constructor(
    private readonly telegram: TelegramService,
    private readonly sns: SnsEmbedService,
    private readonly settings: SnsTelegramSettingsService,
  ) {}

  onModuleInit(): void {
    if (!this.telegram.enabled) return;
    const c = new Composer<Context>();
    c.on(['message:text', 'message:caption'], async (ctx, next) => {
      const text = ctx.message.text ?? ctx.message.caption ?? '';
      if (text.startsWith('/')) return next();
      // Never embed bot output (ours, other embed bots, inline-bot posts):
      // two embed bots answering each other would loop forever.
      if (ctx.message.from?.is_bot || ctx.message.via_bot) return next();
      const links = this.links(text);
      if (!links.length) return next();

      await ctx.replyWithChatAction('typing').catch(() => undefined);
      const blur = await this.settings.nsfwBlur(String(ctx.chat.id));
      let resolved = 0;
      for (const [i, link] of links.entries()) {
        const data = await this.sns.resolve(link);
        if (!data) continue;
        resolved++;
        if (data.skip) continue; // loaded, but not worth a card
        if (await this.sendRich(ctx, ctx.message.message_id, data, blur))
          continue;
        // Older path (photo/video + caption, album button) if rich fails.
        const view = await this.fitVideos(snsTelegramView(data));
        if (!blur) view.spoiler = false;
        await this.send(ctx, ctx.message.message_id, view, i);
      }
      // Nothing could be loaded: a ❌ reaction instead of a reply.
      if (!resolved)
        await ctx.api
          .setMessageReaction(ctx.chat.id, ctx.message.message_id, [
            { type: 'emoji', emoji: SnsEmbedConstants.TG_FAILED_REACTION },
          ])
          .catch(() => undefined);
    });
    c.callbackQuery(new RegExp(`^${CB_ALBUM}(\\d+)$`), (ctx) =>
      this.sendAlbum(ctx, Number(ctx.match[1])),
    );
    this.telegram.use(c);
  }

  private links(text: string) {
    return findSnsLinks(text, TELEGRAM_PROVIDERS).slice(
      0,
      SnsEmbedConstants.MAX_LINKS_PER_MESSAGE,
    );
  }

  /**
   * Telegram fetches a video URL only up to 20 MB, and hangs a long time on
   * bigger ones before failing. Videos over that (or of unknown size) are
   * replaced by their cover (if known) and get a "▶️ Video" link button instead.
   */
  async fitVideos(view: SnsTelegramView): Promise<SnsTelegramView> {
    const videos = view.media.filter((m) => m.type === 'video');
    if (!videos.length) return view;
    const sizes = await Promise.all(
      videos.map((v) => this.sns.checkVideoSize(v.url)),
    );
    const tooBig = videos.filter((_, i) => sizes[i] > TG_URL_VIDEO_MAX_BYTES);
    if (!tooBig.length) return view;
    return {
      ...view,
      // The cover takes the video's place when there is one.
      media: view.media.flatMap((m) =>
        !tooBig.includes(m)
          ? [m]
          : m.thumb
            ? [{ type: 'photo' as const, url: m.thumb }]
            : [],
      ),
      keyboard: [
        ...view.keyboard.slice(0, -1),
        [
          ...view.keyboard[view.keyboard.length - 1],
          ...tooBig.slice(0, 2).map((v, i) => ({
            text: tooBig.length > 1 ? `▶️ Video ${i + 1}` : '▶️ Video',
            url: v.url,
          })),
        ],
      ],
    };
  }

  /**
   * The card as one rich message (Bot API 10.1): every media item in a
   * slideshow, text, small stats footer and buttons. If Telegram refuses
   * the media (a host it cannot fetch), the card goes again without it.
   * Returns false when even that fails, so the caller can fall back.
   */
  async sendRich(
    ctx: Context,
    messageId: number,
    data: IFxEmbed,
    blur: boolean,
  ): Promise<boolean> {
    const sizes = await Promise.all(
      (data.videos ?? []).map((v) => this.sns.checkVideoSize(v)),
    );
    const tooBigVideos = (data.videos ?? []).filter(
      (_, i) => sizes[i] > TG_URL_VIDEO_MAX_BYTES,
    );
    const spoiler = Boolean(data.nsfw) && blur;
    for (const noMedia of [false, true]) {
      try {
        await ctx.api.sendRichMessage(
          ctx.chat!.id,
          {
            html: snsTelegramRich(data, { spoiler, noMedia, tooBigVideos }),
            skip_entity_detection: true,
          },
          {
            reply_parameters: {
              message_id: messageId,
              allow_sending_without_reply: true,
            },
          },
        );
        return true;
      } catch (err: any) {
        this.logger.warn(
          `Rich SNS card failed${noMedia ? ' (no media)' : ''}: ${err?.description ?? String(err)}`,
        );
      }
    }
    return false;
  }

  /** Buttons under the card; "Xem album" sits next to "Mở trên …". */
  keyboard(view: SnsTelegramView, linkIndex: number) {
    const rows = view.keyboard.map((row) => [...row]) as any[][];
    if (view.media.length > 1)
      rows[rows.length - 1].push({
        text: `🖼️ Xem album (${view.media.length})`,
        callback_data: `${CB_ALBUM}${linkIndex}`,
      });
    return { inline_keyboard: rows };
  }

  /** First photo / video with the caption; text alone if Telegram can't fetch the media. */
  async send(
    ctx: Context,
    messageId: number,
    view: SnsTelegramView,
    linkIndex = 0,
  ): Promise<void> {
    const common = {
      parse_mode: 'HTML' as const,
      reply_parameters: { message_id: messageId },
      reply_markup: this.keyboard(view, linkIndex),
    };
    const [first] = view.media;
    try {
      if (first?.type === 'video') {
        await ctx.replyWithVideo(first.url, {
          ...common,
          caption: view.text,
          has_spoiler: view.spoiler,
        });
        return;
      }
      if (first?.type === 'photo') {
        await ctx.replyWithPhoto(first.url, {
          ...common,
          caption: view.text,
          has_spoiler: view.spoiler,
        });
        return;
      }
    } catch (err) {
      // Telegram fetches media by URL itself (20 MB cap, some hosts refuse):
      // fall back to the text.
      this.logger.warn(`Telegram media send failed: ${String(err)}`);
    }
    await ctx
      .reply(view.text, {
        ...common,
        link_preview_options: { is_disabled: true },
      })
      .catch((err) => this.logger.error(`Could not send SNS embed: ${err}`));
  }

  /**
   * One album, retried: Telegram fetches each URL itself and gives up on a
   * slow host (phixiv renders uncached pages on demand), and a burst of
   * albums can hit 429. Waits retry_after, or a few seconds, then tries
   * again.
   */
  async sendBatch(
    ctx: Context,
    batch: any[],
    replyTo: number,
    attempts = ALBUM_ATTEMPTS,
  ): Promise<boolean> {
    for (let i = 1; i <= attempts; i++) {
      try {
        await ctx.replyWithMediaGroup(batch, {
          reply_parameters: {
            message_id: replyTo,
            allow_sending_without_reply: true,
          },
        });
        return true;
      } catch (err: any) {
        const retryAfter = Number(err?.parameters?.retry_after) || 0;
        this.logger.warn(
          `Telegram album (${batch.length}) attempt ${i}/${attempts} failed: ${err?.description ?? String(err)}`,
        );
        if (i < attempts)
          await sleep((retryAfter || ALBUM_RETRY_DELAY_S * i) * 1000);
      }
    }
    return false;
  }

  /**
   * "Xem album": resolve the post again from the message the card replied
   * to and send every media item, nothing else. The button goes away after.
   */
  async sendAlbum(ctx: Context, linkIndex: number): Promise<void> {
    const card = ctx.callbackQuery?.message as any;
    const original = card?.reply_to_message;
    const text: string = original?.text ?? original?.caption ?? '';
    const link = this.links(text)[linkIndex];
    if (!card || !link) {
      await ctx
        .answerCallbackQuery({ text: 'Không tìm thấy tin nhắn gốc.' })
        .catch(() => undefined);
      return;
    }
    await ctx.answerCallbackQuery().catch(() => undefined);
    const data = await this.sns.resolve(link);
    if (!data) return;
    const view = await this.fitVideos(snsTelegramView(data));
    const spoiler =
      view.spoiler && (await this.settings.nsfwBlur(String(card.chat.id)));
    const items = view.media.map((m) =>
      m.type === 'video'
        ? InputMediaBuilder.video(m.url, { has_spoiler: spoiler })
        : InputMediaBuilder.photo(m.url, { has_spoiler: spoiler }),
    );
    if (items.length < 2) return;
    // Every item, in order, in albums of up to 10. One failed album does
    // not stop the rest; the button stays if anything failed (retry).
    let failed = 0;
    for (const batch of albumBatches(items))
      if (!(await this.sendBatch(ctx, batch, card.message_id))) failed++;
    if (failed) return;
    // Drop the album button; keep the others.
    const rows = (card.reply_markup?.inline_keyboard ?? [])
      .map((row: any[]) =>
        row.filter((b) => !b.callback_data?.startsWith(CB_ALBUM)),
      )
      .filter((row: any[]) => row.length);
    await ctx
      .editMessageReplyMarkup({ reply_markup: { inline_keyboard: rows } })
      .catch(() => undefined);
  }
}

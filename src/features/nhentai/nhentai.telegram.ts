import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Composer, Context, InlineKeyboard } from 'grammy';
import { TelegramService } from '../../core/telegram';
import {
  INHentai,
  NHentaiRateLimitError,
  NHentaiService,
} from './nhentai.service';

const MAX_CODES_PER_MESSAGE = 3;
const CAPTION_MAX = 1024;

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const tagNames = (data: INHentai, type: string): string =>
  data.tags
    ?.filter((t) => t.type === type)
    .map((t) => t.name)
    .join(', ') || 'none';

/** 6-digit codes in a message, ignoring links and longer numbers. */
export const findNHentaiCodes = (text: string): string[] => {
  const codes =
    text.replace(/https?:\/\/\S+/g, '').match(/(?<!\d)\d{6}(?!\d)/g) ?? [];
  return [...new Set(codes)].slice(0, MAX_CODES_PER_MESSAGE);
};

export const nhentaiCaption = (data: INHentai): string => {
  const title =
    data.title.pretty || data.title.english || data.title.japanese || '';
  const lines = [
    `<b>${escapeHtml(title || `#${data.id}`)}</b>`,
    `🔢 <code>${data.id}</code> · 📄 ${data.num_pages} trang · ❤️ ${data.num_favorites}`,
  ];
  if (data.tags) {
    lines.push(
      `🎭 <b>Parodies:</b> ${escapeHtml(tagNames(data, 'parody'))}`,
      `👤 <b>Characters:</b> ${escapeHtml(tagNames(data, 'character'))}`,
      `✏️ <b>Artists:</b> ${escapeHtml(tagNames(data, 'artist'))}`,
      `🌐 <b>Languages:</b> ${escapeHtml(tagNames(data, 'language'))}`,
      `🏷 <b>Tags:</b> ${escapeHtml(tagNames(data, 'tag'))}`,
    );
  }
  let caption = lines.join('\n');
  if (caption.length > CAPTION_MAX) {
    // Tags come last, so cutting the tail only shortens the tag list.
    caption = caption.slice(0, CAPTION_MAX - 1).replace(/&[a-z]*$/, '') + '…';
  }
  return caption;
};

/**
 * Direct messages only: a 6-digit code (or several, up to 3) gets a reply
 * with the gallery's cover and info. Messages without a code pass through
 * to the other Telegram handlers.
 */
@Injectable()
export class NHentaiTelegramHandler implements OnModuleInit {
  private readonly logger = new Logger(NHentaiTelegramHandler.name);

  constructor(
    private readonly telegram: TelegramService,
    private readonly nhentai: NHentaiService,
  ) {}

  onModuleInit(): void {
    if (!this.telegram.enabled) return;
    const c = new Composer<Context>();
    c.chatType('private').on('message:text', async (ctx, next) => {
      const text = ctx.message.text;
      if (text.startsWith('/')) return next();
      const codes = findNHentaiCodes(text);
      if (!codes.length) return next();
      await this.reply(ctx, codes);
    });
    this.telegram.use(c);
  }

  private async reply(ctx: Context, codes: string[]): Promise<void> {
    await ctx.replyWithChatAction('upload_photo').catch(() => undefined);
    for (const code of codes) {
      let data: INHentai | null;
      try {
        data = await this.nhentai.getGallery(code);
      } catch (err) {
        const msg =
          err instanceof NHentaiRateLimitError
            ? err.message
            : `❌ Không lấy được <code>${code}</code>.`;
        if (!(err instanceof NHentaiRateLimitError)) {
          this.logger.warn(`nhentai ${code}: ${String(err)}`);
        }
        await ctx.reply(msg, { parse_mode: 'HTML' }).catch(() => undefined);
        if (err instanceof NHentaiRateLimitError) return;
        continue;
      }
      if (!data) {
        await ctx
          .reply(`❌ Không tìm thấy <code>${code}</code>.`, {
            parse_mode: 'HTML',
            reply_parameters: { message_id: ctx.msg!.message_id },
          })
          .catch(() => undefined);
        continue;
      }
      const caption = nhentaiCaption(data);
      const keyboard = new InlineKeyboard().url(
        '📖 Đọc',
        `https://nhentai.net/g/${data.id}/`,
      );
      const opts = {
        caption,
        parse_mode: 'HTML' as const,
        reply_markup: keyboard,
        has_spoiler: true,
        reply_parameters: { message_id: ctx.msg!.message_id },
      };
      try {
        await ctx.replyWithPhoto(data.coverUrl, opts);
      } catch {
        // Telegram could not fetch the cover: send the info without it.
        await ctx
          .reply(caption, {
            parse_mode: 'HTML',
            reply_markup: keyboard,
            reply_parameters: opts.reply_parameters,
          })
          .catch((err) =>
            this.logger.error(`Could not send nhentai ${code}: ${err}`),
          );
      }
    }
  }
}

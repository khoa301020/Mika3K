import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Composer, Context } from 'grammy';
import { TelegramService } from '../../core/telegram';
import { NHentaiService } from './nhentai.service';
import {
  findNHentaiCodes,
  lookupNHentaiCodes,
  toNHentaiView,
} from './nhentai.view';
import { nhentaiTelegramCaption, nhentaiTelegramKeyboard } from './presenters';

/**
 * Telegram, direct messages only: each 6-digit code (up to 3) gets a reply
 * with the cover and info. Messages without a code go to other handlers.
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
      if (ctx.message.text.startsWith('/')) return next();
      const codes = findNHentaiCodes(ctx.message.text);
      if (!codes.length) return next();
      await this.reply(ctx, ctx.message.message_id, codes);
    });
    this.telegram.use(c);
  }

  private async reply(
    ctx: Context,
    messageId: number,
    codes: string[],
  ): Promise<void> {
    const reply_parameters = { message_id: messageId };
    await ctx.replyWithChatAction('upload_photo').catch(() => undefined);
    const results = await lookupNHentaiCodes(this.nhentai, codes).catch(
      (err) => {
        this.logger.warn(`nhentai lookup failed: ${String(err)}`);
        return null;
      },
    );
    if (!results) {
      await ctx.reply('❌ Lỗi khi tra nhentai.', { reply_parameters });
      return;
    }

    for (const r of results) {
      if (r.status === 'rate_limited') {
        await ctx.reply(r.message, { reply_parameters });
        continue;
      }
      if (r.status === 'not_found') {
        await ctx.reply(`❌ Không tìm thấy <code>${r.code}</code>.`, {
          parse_mode: 'HTML',
          reply_parameters,
        });
        continue;
      }
      const view = toNHentaiView(r.gallery);
      const caption = nhentaiTelegramCaption(view);
      const reply_markup = nhentaiTelegramKeyboard(view);
      try {
        await ctx.replyWithPhoto(view.coverUrl, {
          caption,
          parse_mode: 'HTML',
          has_spoiler: true,
          reply_markup,
          reply_parameters,
        });
      } catch {
        // Telegram could not fetch the cover: send the info without it.
        await ctx
          .reply(caption, {
            parse_mode: 'HTML',
            reply_markup,
            reply_parameters,
          })
          .catch((err) =>
            this.logger.error(`Could not send nhentai ${r.code}: ${err}`),
          );
      }
    }
  }
}

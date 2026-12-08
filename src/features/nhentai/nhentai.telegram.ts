import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Composer, Context } from 'grammy';
import { TelegramService } from '../../core/telegram';
import { sendRich } from '../../core/telegram/telegram-rich';
import { SnsTelegramSettingsService } from '../sns-embed/sns-embed.telegram-settings';
import { NHentaiService } from './nhentai.service';
import {
  findNHentaiCodes,
  lookupNHentaiCodes,
  NHentaiView,
  toNHentaiView,
} from './nhentai.view';
import {
  nhentaiTelegramCaption,
  nhentaiTelegramKeyboard,
  nhentaiTelegramRichHtml,
} from './presenters';

/**
 * Telegram lookups:
 *  - direct messages: any 6-digit code (up to 3) in a text gets a reply;
 *  - every chat: /nh <code…> (groups use this, so ordinary numbers in a
 *    group conversation never trigger a lookup).
 * The cover is blurred in groups unless /nsfw (shared with SNS embeds)
 * turned blurring off there; direct messages are never blurred.
 */
@Injectable()
export class NHentaiTelegramHandler implements OnModuleInit {
  private readonly logger = new Logger(NHentaiTelegramHandler.name);

  constructor(
    private readonly telegram: TelegramService,
    private readonly nhentai: NHentaiService,
    private readonly nsfwSettings: SnsTelegramSettingsService,
  ) {}

  onModuleInit(): void {
    if (!this.telegram.enabled) return;
    const c = new Composer<Context>();
    c.command('nh', async (ctx) => {
      const codes = findNHentaiCodes(ctx.match);
      if (!codes.length) {
        await ctx.reply('Dùng: /nh <mã 6 số> (tối đa 3 mã).');
        return;
      }
      await this.reply(ctx, ctx.msg.message_id, codes);
    });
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
    const spoilerCover =
      ctx.chat?.type !== 'private' &&
      (await this.nsfwSettings.nsfwBlur(String(ctx.chat!.id)));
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
      await this.sendGallery(ctx, view, reply_parameters, spoilerCover).catch(
        (err) => this.logger.error(`Could not send nhentai ${r.code}: ${err}`),
      );
    }
  }

  /**
   * Rich message first; if Telegram rejects it (cover it cannot fetch),
   * retry without the cover, then fall back to a classic photo caption.
   */
  private async sendGallery(
    ctx: Context,
    view: NHentaiView,
    reply_parameters: { message_id: number },
    spoilerCover: boolean,
  ): Promise<void> {
    for (const withCover of [true, false]) {
      try {
        await sendRich(
          ctx.api,
          ctx.chat!.id,
          nhentaiTelegramRichHtml(view, { withCover, spoilerCover }),
          { reply_parameters },
        );
        return;
      } catch (err) {
        this.logger.warn(
          `Rich message for ${view.id} failed (cover: ${withCover}): ${String(err)}`,
        );
      }
    }
    await ctx.reply(nhentaiTelegramCaption(view), {
      parse_mode: 'HTML',
      reply_markup: nhentaiTelegramKeyboard(view),
      reply_parameters,
    });
  }
}

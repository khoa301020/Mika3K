import { Injectable, OnModuleInit } from '@nestjs/common';
import { Composer, Context } from 'grammy';
import { TelegramService } from '../../core/telegram';
import { NotifyChannelService, NotifyType } from '../../shared/notify-channel';
import { SteamFreeService } from './steam-free.service';

/** /steamfree on|off: private chats freely, groups only for admins. */
@Injectable()
export class SteamFreeTelegramHandler implements OnModuleInit {
  constructor(
    private readonly telegram: TelegramService,
    private readonly notify: NotifyChannelService,
    private readonly steamFree: SteamFreeService,
  ) {}

  onModuleInit(): void {
    if (!this.telegram.enabled) return;
    const c = new Composer<Context>();
    c.command('steamfree', (ctx) => this.toggle(ctx, ctx.match));
    this.telegram.use(c);
  }

  private async toggle(ctx: Context, arg: string): Promise<void> {
    const chat = ctx.chat;
    if (!chat || !ctx.from) return;
    if (chat.type !== 'private') {
      const member = await ctx.getChatMember(ctx.from.id).catch(() => null);
      if (!member || !['creator', 'administrator'].includes(member.status)) {
        await ctx.reply('❌ Chỉ admin của nhóm mới bật/tắt được.');
        return;
      }
    }
    const chatId = String(chat.id);
    const type = NotifyType.STEAM_FREE_TELEGRAM;
    const action = arg.trim().toLowerCase();
    if (action === 'off') {
      await this.notify.disableChannel(chatId, type);
      await ctx.reply('🔕 Đã tắt báo game Steam miễn phí.');
      return;
    }
    if (action !== 'on') {
      const on = await this.notify.isChannelEnabled(chatId, type);
      await ctx.reply(
        `Báo game Steam miễn phí: ${on ? 'đang bật' : 'đang tắt'}.\nDùng /steamfree on hoặc /steamfree off.`,
      );
      return;
    }
    const already = await this.notify.isChannelEnabled(chatId, type);
    await this.notify.enableChannel('telegram', chatId, type);
    if (already) {
      await ctx.reply('✅ Chat này đã bật báo game Steam miễn phí từ trước.');
      return;
    }
    await ctx.reply(
      '✅ Đã bật báo game Steam miễn phí. Các game đang miễn phí sẽ được gửi ngay.',
    );
    for (const deal of await this.steamFree.active()) {
      await this.steamFree.sendTelegram(chatId, deal);
    }
  }
}

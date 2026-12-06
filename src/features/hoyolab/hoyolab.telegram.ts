import { Injectable, OnModuleInit } from '@nestjs/common';
import { Composer, Context } from 'grammy';
import { TelegramService } from '../../core/telegram';
import { AppCacheService } from '../../shared/cache';
import { HoyolabService } from './hoyolab.service';

export const TG_LINK_PREFIX = 'hoyolab-tglink:';
export const TG_LINK_TTL_MS = 10 * 60 * 1000;

/** `/hoyolink <code>`: binds this Telegram chat to a Discord HoYoLAB user. */
@Injectable()
export class HoyolabTelegramHandler implements OnModuleInit {
  constructor(
    private readonly telegram: TelegramService,
    private readonly cache: AppCacheService,
    private readonly hoyolab: HoyolabService,
  ) {}

  onModuleInit(): void {
    if (!this.telegram.enabled) return;
    const c = new Composer<Context>();
    c.chatType('private').command('hoyolink', async (ctx) => {
      const code = ctx.match.trim().toUpperCase();
      const key = `${TG_LINK_PREFIX}${code}`;
      const discordId = code ? await this.cache.get<string>(key) : undefined;
      if (!discordId) {
        await ctx.reply(
          '❌ Mã không đúng hoặc đã hết hạn. Tạo mã mới bằng /hoyolab notify trên Discord.',
        );
        return;
      }
      await this.cache.del(key);
      await this.hoyolab.linkTelegram(discordId, String(ctx.from.id));
      await ctx.reply('✅ Đã liên kết. Nhắc nhở HoYoLAB sẽ được gửi tới đây.');
    });
    this.telegram.use(c);
  }
}

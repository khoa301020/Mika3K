import { Injectable, Logger } from '@nestjs/common';
import { Client } from 'discord.js';
import { TelegramService } from '../../core/telegram';
import { discordToTelegramHtml } from './hoyolab-telegram.format';

export type THoyolabNotifyVia = 'discord' | 'telegram' | 'both';

export interface IHoyolabRecipient {
  userId: string;
  notifyVia?: THoyolabNotifyVia | null;
  telegramId?: string | null;
}

/** Sends HoYoLAB alerts to Discord DM and/or Telegram, per user choice. */
@Injectable()
export class HoyolabNotifier {
  private readonly logger = new Logger(HoyolabNotifier.name);

  constructor(
    private readonly client: Client,
    private readonly telegram: TelegramService,
  ) {}

  /** Discord-markdown text; returns true if at least one channel got it. */
  async send(to: IHoyolabRecipient, content: string): Promise<boolean> {
    const via = to.notifyVia ?? 'discord';
    const wantTelegram =
      (via === 'telegram' || via === 'both') &&
      !!to.telegramId &&
      this.telegram.enabled;
    let ok = false;
    if (wantTelegram)
      ok = (await this.toTelegram(to.telegramId!, content)) || ok;
    // Discord also covers "telegram" when Telegram is not usable.
    if (via !== 'telegram' || !wantTelegram || !ok)
      ok = (await this.toDiscord(to.userId, content)) || ok;
    return ok;
  }

  private async toDiscord(userId: string, content: string): Promise<boolean> {
    try {
      const user = await this.client.users.fetch(userId);
      await user.send({ content });
      return true;
    } catch (e) {
      this.logger.warn(`Cannot DM ${userId}: ${(e as Error)?.message}`);
      return false;
    }
  }

  private async toTelegram(chatId: string, content: string): Promise<boolean> {
    try {
      await this.telegram.bot!.api.sendMessage(
        chatId,
        discordToTelegramHtml(content),
        { parse_mode: 'HTML', link_preview_options: { is_disabled: true } },
      );
      return true;
    } catch (e) {
      this.logger.warn(
        `Cannot message Telegram ${chatId}: ${(e as Error)?.message}`,
      );
      return false;
    }
  }
}

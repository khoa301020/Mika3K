import { Injectable, Logger } from '@nestjs/common';
import { Client } from 'discord.js';
import { TelegramService } from '../../core/telegram';
import { discordToTelegramHtml } from './hoyolab-telegram.format';
import { renderCardRich } from './hoyolab-telegram.rich';
import {
  IHoyoCard,
  renderCardDiscord,
  renderCardTelegram,
} from './hoyolab-card';

/** A card, or plain Discord-markdown text for one-off notices. */
export type THoyoMessage = IHoyoCard | string;

export const discordPayload = (m: THoyoMessage) =>
  typeof m === 'string' ? { content: m } : renderCardDiscord(m);
export const telegramHtml = (m: THoyoMessage) =>
  typeof m === 'string' ? discordToTelegramHtml(m) : renderCardTelegram(m);

export type THoyolabNotifyVia = 'discord' | 'telegram' | 'both' | 'none';

/** Notification kinds that can be routed separately. */
export const NOTIFY_KINDS = [
  'redeem',
  'dailyTasks',
  'stamina',
  'cookie',
  'weekly',
  'endgame',
  'diary',
] as const;
export type THoyoNotifyKind = (typeof NOTIFY_KINDS)[number];

export const NOTIFY_KIND_LABEL: Record<THoyoNotifyKind, string> = {
  redeem: 'Tự nhập code',
  dailyTasks: 'Nhiệm vụ ngày 00:00 / 02:30',
  stamina: 'Stamina / expedition',
  cookie: 'Cookie hết hạn',
  weekly: 'Việc tuần (tối Chủ nhật)',
  endgame: 'Endgame sắp hết mùa',
  diary: 'Thu nhập tháng (ngày 1)',
};

export interface IHoyolabRecipient {
  userId: string;
  /** Default for every kind. */
  notifyVia?: THoyolabNotifyVia | null;
  /** Per-kind overrides of notifyVia. */
  notifyChannels?: Partial<Record<THoyoNotifyKind, THoyolabNotifyVia>> | null;
  telegramId?: string | null;
}

/** Where one kind of message goes for this user ('none' = stay silent). */
export function resolveVia(
  to: Pick<IHoyolabRecipient, 'notifyVia' | 'notifyChannels'>,
  kind: THoyoNotifyKind,
): THoyolabNotifyVia {
  return to.notifyChannels?.[kind] ?? to.notifyVia ?? 'discord';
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
  async send(
    to: IHoyolabRecipient,
    kind: THoyoNotifyKind,
    content: THoyoMessage,
  ): Promise<boolean> {
    const via = resolveVia(to, kind);
    if (via === 'none') return false;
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

  async toDiscord(userId: string, content: THoyoMessage): Promise<boolean> {
    try {
      const user = await this.client.users.fetch(userId);
      await user.send(discordPayload(content) as any);
      return true;
    } catch (e) {
      this.logger.warn(`Cannot DM ${userId}: ${(e as Error)?.message}`);
      return false;
    }
  }

  async toTelegram(chatId: string, content: THoyoMessage): Promise<boolean> {
    if (typeof content !== 'string') {
      try {
        await this.telegram.bot!.api.sendRichMessage(chatId, {
          markdown: renderCardRich(content),
        });
        return true;
      } catch (e) {
        this.logger.warn(
          `Rich message to ${chatId} failed, sending HTML: ${(e as Error)?.message}`,
        );
      }
    }
    try {
      await this.telegram.bot!.api.sendMessage(chatId, telegramHtml(content), {
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
      });
      return true;
    } catch (e) {
      this.logger.warn(
        `Cannot message Telegram ${chatId}: ${(e as Error)?.message}`,
      );
      return false;
    }
  }
}

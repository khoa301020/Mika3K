import { Injectable, Logger } from '@nestjs/common';
import { GrammyError, InlineKeyboard, InputFile } from 'grammy';
import { InputMediaPhoto } from 'grammy/types';
import { TelegramService } from '../../../core/telegram';
import { DeliveryTrackerService } from '../delivery-tracker.service';
import type { IBroadcastTarget } from '../delivery-tracker.types';
import { TelegramNotifySettingsService } from '../telegram/telegram-notify-settings.service';
import { TelegramTrackFormatter } from '../telegram/telegram-track.formatter';
import {
  isTelegramOwner,
  telegramChatOfOwner,
  TrackingEvent,
  TrackingNotifier,
} from './tracking-notifier';

/** Telegram allows at most 1024 caption characters. */
const CAPTION_LIMIT = 1024;

@Injectable()
export class TelegramTrackingNotifier implements TrackingNotifier {
  private readonly logger = new Logger(TelegramTrackingNotifier.name);

  constructor(
    private readonly telegram: TelegramService,
    private readonly formatter: TelegramTrackFormatter,
    private readonly trackerService: DeliveryTrackerService,
    private readonly notifySettings: TelegramNotifySettingsService,
  ) {}

  supportsTarget(target: IBroadcastTarget): boolean {
    return target.type === 'telegram' && !!target.chatId;
  }

  supportsOwner(ownerId: string): boolean {
    return isTelegramOwner(ownerId);
  }

  async sendToTarget(
    target: IBroadcastTarget,
    event: TrackingEvent,
  ): Promise<void> {
    await this.sendHandlingChatErrors(target.chatId!, event);
  }

  async sendToOwner(ownerId: string, event: TrackingEvent): Promise<void> {
    await this.sendHandlingChatErrors(telegramChatOfOwner(ownerId), event);
  }

  /**
   * 403 (bot blocked, kicked from the group): drop that chat's targets so the
   * cron stops failing on it every poll. A group upgraded to a supergroup
   * gets a new chat id: move the targets and send again.
   */
  private async sendHandlingChatErrors(
    chatId: string,
    event: TrackingEvent,
  ): Promise<void> {
    try {
      await this.send(chatId, event);
    } catch (err) {
      if (!(err instanceof GrammyError)) throw err;
      const newChatId = err.parameters?.migrate_to_chat_id;
      if (newChatId) {
        await this.trackerService.migrateTelegramChat(
          chatId,
          String(newChatId),
        );
        this.logger.log(`Telegram chat ${chatId} migrated to ${newChatId}`);
        await this.send(String(newChatId), event);
        return;
      }
      if (err.error_code === 403) {
        const removed =
          await this.trackerService.removeTelegramChatTargets(chatId);
        this.logger.warn(
          `Telegram chat ${chatId} unreachable (${err.description}); removed it from ${removed} tracker(s).`,
        );
        return;
      }
      throw err;
    }
  }

  private async send(chatId: string, event: TrackingEvent): Promise<void> {
    const api = this.telegram.bot?.api;
    if (!api) return;
    const text = this.render(event);
    // Updates stay button-free to keep busy groups compact (details: /list).
    const keyboard: InlineKeyboard | undefined =
      event.kind === 'stale'
        ? this.formatter.trackerKeyboard(event.doc)
        : undefined;
    // Per-chat /silent settings: no sound, the message still arrives.
    const disable_notification = await this.notifySettings
      .isSilent(chatId, event)
      .catch(() => false);
    const textOptions = {
      parse_mode: 'HTML' as const,
      link_preview_options: { is_disabled: true },
      reply_markup: keyboard,
      disable_notification,
    };

    if (event.kind !== 'update' || !event.photos.length) {
      await api.sendMessage(chatId, text, textOptions);
      return;
    }

    // Delivery photos. A single photo carries the text and buttons;
    // albums cannot have buttons, so the text follows as its own message.
    const photos = event.photos.slice(0, 10);
    if (photos.length === 1 && text.length <= CAPTION_LIMIT) {
      await api.sendPhoto(
        chatId,
        new InputFile(photos[0].buffer, photos[0].filename),
        {
          caption: text,
          parse_mode: 'HTML',
          reply_markup: keyboard,
          disable_notification,
        },
      );
      return;
    }
    const media: InputMediaPhoto[] = photos.map((p) => ({
      type: 'photo',
      media: new InputFile(p.buffer, p.filename),
    }));
    if (media.length === 1) {
      await api.sendPhoto(chatId, media[0].media, { disable_notification });
    } else {
      await api.sendMediaGroup(chatId, media, { disable_notification });
    }
    await api.sendMessage(chatId, text, textOptions);
  }

  private render(event: TrackingEvent): string {
    switch (event.kind) {
      case 'update':
        return this.formatter.update(event.doc, event.record, event.status);
      case 'displaySwap':
        return this.formatter.displaySwap(event.doc, event.newDisplayCode);
      case 'stale':
        return this.formatter.stale(event.doc);
      case 'autoFailed':
        return this.formatter.autoFailed(event.doc, event.days);
    }
  }
}

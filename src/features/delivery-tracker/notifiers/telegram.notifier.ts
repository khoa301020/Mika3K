import { Injectable, Logger } from '@nestjs/common';
import { GrammyError, InlineKeyboard, InputFile } from 'grammy';
import { InputMediaPhoto } from 'grammy/types';
import { TelegramService } from '../../../core/telegram';
import { DeliveryTrackerService } from '../delivery-tracker.service';
import type { IBroadcastTarget } from '../delivery-tracker.types';
import { TelegramNotifySettingsService } from '../telegram/telegram-notify-settings.service';
import {
  isAwaitingPickup,
  TelegramQrPinService,
} from '../telegram/telegram-qr-pin.service';
import { TelegramTrackFormatter } from '../telegram/telegram-track.formatter';
import {
  isTelegramOwner,
  telegramChatOfOwner,
  TrackingEvent,
  TrackingNotifier,
} from './tracking-notifier';

/** Callback data of preview buttons: answered by the admin preview, nothing else. */
export const PREVIEW_NOOP_CALLBACK = 'ap:noop';

/** Same buttons, but callback ones do nothing (links and copy stay). */
export function neutralizeKeyboard(kb: InlineKeyboard): InlineKeyboard {
  return new InlineKeyboard(
    kb.inline_keyboard.map((row) =>
      row.map((b) =>
        'callback_data' in b
          ? { ...b, callback_data: PREVIEW_NOOP_CALLBACK }
          : b,
      ),
    ),
  );
}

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
    private readonly pins: TelegramQrPinService,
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
    // Picked up (or closed): its QR needs no scanning anywhere any more.
    // Every chat, not just this target: pickup is the parcel's, and a group
    // that became a supergroup keeps its pins under the new id.
    if (
      (event.kind === 'update' && !isAwaitingPickup(event.status)) ||
      event.kind === 'autoFailed'
    ) {
      await this.pins
        .unpinCodes([
          event.doc.trackingCode,
          event.doc.providerMeta?.displayCode,
        ])
        .catch((err) => this.logger.debug(`QR unpin failed: ${String(err)}`));
    }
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

  /**
   * Admin preview: the real send path, minus the chat-error handling that
   * edits trackers, with every callback button replaced by a no-op.
   */
  async sendPreview(chatId: string, event: TrackingEvent): Promise<void> {
    await this.send(chatId, event, true);
  }

  /** Text and buttons this notifier sends for an event. */
  describe(event: TrackingEvent): {
    text: string;
    keyboard?: InlineKeyboard;
  } {
    // Updates stay button-free to keep busy groups compact (details: /list).
    const keyboard =
      event.kind === 'stale'
        ? this.formatter.trackerKeyboard(event.doc)
        : undefined;
    return { text: this.render(event), keyboard };
  }

  private async send(
    chatId: string,
    event: TrackingEvent,
    preview = false,
  ): Promise<void> {
    const api = this.telegram.bot?.api;
    if (!api) return;
    const described = this.describe(event);
    const text = described.text;
    const keyboard =
      preview && described.keyboard
        ? neutralizeKeyboard(described.keyboard)
        : described.keyboard;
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

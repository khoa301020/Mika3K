import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Cron } from '@nestjs/schedule';
import { Model } from 'mongoose';
import { TelegramService } from '../../../core/telegram';
import { DeliveryTrackerHelper } from '../delivery-tracker.helper';
import { DeliveryStatus } from '../delivery-tracker.types';
import { TelegramQrPin, TelegramQrPinDocument } from './telegram-qr-pin.schema';

/** Pins older than this are dropped even without a pickup update. */
const PIN_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

/** Not picked up yet: the QR still has to be scanned at the drop-off point. */
export function isAwaitingPickup(status: DeliveryStatus | undefined): boolean {
  return !status || status === DeliveryStatus.PENDING;
}

/**
 * Pins QR messages of codes waiting for pickup, separate from tracking.
 * Unpinned by a tracked code's update (instant) or by a light pickup check
 * of every pinned code (covers codes dropped with --no-tracking).
 */
@Injectable()
export class TelegramQrPinService {
  private readonly logger = new Logger(TelegramQrPinService.name);

  constructor(
    private readonly telegram: TelegramService,
    private readonly trackerHelper: DeliveryTrackerHelper,
    @InjectModel(TelegramQrPin.name)
    private readonly pinModel: Model<TelegramQrPinDocument>,
  ) {}

  /** Pin silently; skipped when the bot may not pin in this chat. */
  async pin(chatId: string, messageId: number, code: string): Promise<void> {
    const api = this.telegram.bot?.api;
    if (!api) return;
    try {
      await api.pinChatMessage(chatId, messageId, {
        disable_notification: true,
      });
      await this.pinModel.updateOne(
        { chatId, messageId },
        { $set: { code: code.toUpperCase() } },
        { upsert: true },
      );
    } catch (err) {
      this.logger.warn(`QR not pinned in ${chatId}: ${String(err)}`);
    }
  }

  /** A group became a supergroup: its pins live under the new id. */
  async migrateChat(from: string, to: string): Promise<void> {
    await this.pinModel.updateMany({ chatId: from }, { $set: { chatId: to } });
  }

  /** Unpin every QR of these codes (in one chat, or everywhere). */
  async unpinCodes(
    codes: (string | null | undefined)[],
    chatId?: string,
  ): Promise<number> {
    const list = [
      ...new Set(codes.filter(Boolean).map((c) => c!.toUpperCase())),
    ];
    if (!list.length) return 0;
    const pins = await this.pinModel
      .find({ code: { $in: list }, ...(chatId ? { chatId } : {}) })
      .lean();
    await this.unpin(pins);
    return pins.length;
  }

  /**
   * Every 15 minutes: ask the carrier about each pinned code (once per
   * code) and unpin the ones picked up. Old pins are dropped too.
   */
  @Cron('0 */15 * * * *')
  async checkPickups(): Promise<void> {
    if (!this.telegram.enabled) return;
    const pins = await this.pinModel.find().lean();
    if (!pins.length) return;

    const now = Date.now();
    const expired = pins.filter(
      (p) =>
        p.createdAt && now - new Date(p.createdAt).getTime() > PIN_MAX_AGE_MS,
    );
    await this.unpin(expired);

    const codes = [
      ...new Set(pins.filter((p) => !expired.includes(p)).map((p) => p.code)),
    ];
    for (const code of codes) {
      try {
        if (!(await this.isPickedUp(code))) continue;
        const done = await this.unpinCodes([code]);
        this.logger.log(`Picked up: unpinned ${done} QR of ${code}.`);
      } catch (err) {
        this.logger.debug(`Pickup check of ${code} failed: ${String(err)}`);
      }
    }
  }

  private async isPickedUp(code: string): Promise<boolean> {
    const name = this.trackerHelper.detectProvider(code);
    const provider = name ? this.trackerHelper.getProvider(name) : undefined;
    if (!provider) return false;
    const records = await provider.fetchTracking(code);
    return !isAwaitingPickup(provider.resolveStatus(records));
  }

  private async unpin(
    pins: { chatId: string; messageId: number }[],
  ): Promise<void> {
    if (!pins.length) return;
    const api = this.telegram.bot?.api;
    for (const p of pins) {
      await api
        ?.unpinChatMessage(p.chatId, p.messageId)
        .catch((err) =>
          this.logger.warn(`QR not unpinned in ${p.chatId}: ${String(err)}`),
        );
      await this.pinModel.deleteOne({
        chatId: p.chatId,
        messageId: p.messageId,
      });
    }
  }
}

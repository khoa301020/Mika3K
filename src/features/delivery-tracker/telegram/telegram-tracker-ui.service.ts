import { DeliveryStatus } from '../delivery-tracker.types';
import { Injectable, Logger } from '@nestjs/common';
import { InlineKeyboard } from 'grammy';
import { TelegramService } from '../../../core/telegram';
import { DeliveryTrackerService } from '../delivery-tracker.service';
import { DeliveryTrackerDocument } from '../schemas/delivery-tracker.schema';
import { CB, TelegramTrackFormatter } from './telegram-track.formatter';

const MEMORY_TTL_MS = 3 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 2000;
const REMARK_MAX_LENGTH = 100;

/** Replies that mean "keep the code as the remark". */
const SKIP_REMARK = new Set([
  '-',
  '.',
  'bỏ qua',
  'bo qua',
  'skip',
  'không',
  'ko',
]);

interface QrMessage {
  messageId: number;
  /** Album items cannot carry buttons. */
  hasKeyboard: boolean;
  expires: number;
}

interface RemarkPrompt {
  trackerId: string;
  expires: number;
}

/**
 * Shared Telegram state for trackers: which QR message shows which code
 * (so a remark change updates its caption) and which bot messages are
 * "type a remark" prompts. Kept in memory: after a restart old QR
 * messages are simply not edited any more.
 */
/** Not picked up yet: the QR still has to be scanned at the drop-off point. */
export function isAwaitingPickup(status: DeliveryStatus | undefined): boolean {
  return !status || status === DeliveryStatus.PENDING;
}

@Injectable()
export class TelegramTrackerUiService {
  private readonly logger = new Logger(TelegramTrackerUiService.name);
  private readonly qrMessages = new Map<string, QrMessage>();
  private readonly prompts = new Map<string, RemarkPrompt>();

  constructor(
    private readonly telegram: TelegramService,
    private readonly trackerService: DeliveryTrackerService,
    private readonly fmt: TelegramTrackFormatter,
  ) {}

  // ─── QR messages ──────────────────────────────────────────────

  /**
   * Pin the QR of a code that still waits for pickup, so unscanned codes
   * are easy to find. Silent; needs the pin right in groups (else skipped).
   */
  async pinQr(
    chatId: string,
    tracker: DeliveryTrackerDocument,
    messageId: number,
  ): Promise<void> {
    const api = this.telegram.bot?.api;
    if (!api || !isAwaitingPickup(tracker.lastKnownStatus)) return;
    try {
      await api.pinChatMessage(chatId, messageId, {
        disable_notification: true,
      });
      await this.trackerService.addTelegramPin(
        String((tracker as any)._id),
        chatId,
        messageId,
      );
    } catch (err) {
      this.logger.debug(`QR not pinned in ${chatId}: ${String(err)}`);
    }
  }

  /** The parcel left the seller: its QR needs no scanning any more. */
  async unpinQrs(
    tracker: DeliveryTrackerDocument,
    chatId: string,
  ): Promise<void> {
    const api = this.telegram.bot?.api;
    const pins = (tracker.telegramPins ?? []).filter(
      (p) => p.chatId === chatId,
    );
    if (!api || !pins.length) return;
    for (const pin of pins) {
      await api
        .unpinChatMessage(chatId, pin.messageId)
        .catch((err) =>
          this.logger.debug(`QR not unpinned in ${chatId}: ${String(err)}`),
        );
    }
    await this.trackerService.removeTelegramPins(
      String((tracker as any)._id),
      chatId,
    );
  }

  rememberQrMessage(
    chatId: string,
    code: string,
    messageId: number,
    hasKeyboard: boolean,
  ): void {
    this.put(this.qrMessages, `${chatId}:${code}`, {
      messageId,
      hasKeyboard,
      expires: Date.now() + MEMORY_TTL_MS,
    });
  }

  /**
   * Caption of a QR image: the code (✅ once tracked here), plus the remark
   * once there is one.
   */
  qrCaption(code: string, remark?: string, tracked = false): string {
    const base = `${tracked ? '✅ ' : ''}<code>${this.fmt.escape(code)}</code>`;
    return remark && remark !== code
      ? `${base}\n📝 <b>${this.fmt.escape(remark)}</b>`
      : base;
  }

  /** Buttons under a QR image of a code that is now tracked. */
  trackedQrKeyboard(tracker: DeliveryTrackerDocument): InlineKeyboard {
    const id = String((tracker as any)._id);
    return new InlineKeyboard()
      .text('📜 Chi tiết', CB.info + id)
      .text('✏️ Ghi chú', CB.remark + id);
  }

  /** Bring the QR message of this code in this chat up to date. */
  async refreshQrMessage(
    chatId: string,
    tracker: DeliveryTrackerDocument,
  ): Promise<void> {
    const api = this.telegram.bot?.api;
    const code = tracker.providerMeta?.displayCode || tracker.trackingCode;
    const qr =
      this.qrMessages.get(`${chatId}:${code}`) ??
      this.qrMessages.get(`${chatId}:${tracker.trackingCode}`);
    if (!api || !qr) return;
    try {
      await api.editMessageCaption(chatId, qr.messageId, {
        caption: this.qrCaption(code, tracker.remark, true),
        parse_mode: 'HTML',
        reply_markup: qr.hasKeyboard
          ? this.trackedQrKeyboard(tracker)
          : undefined,
      });
    } catch (err) {
      // "message is not modified", or the message was deleted
      this.logger.debug(`QR caption not updated: ${String(err)}`);
    }
  }

  // ─── Remark prompts ───────────────────────────────────────────

  /**
   * Ask for a remark with ForceReply, so the reply box opens on this
   * question. Anyone may answer in a group: members have equal rights.
   */
  async askRemark(
    chatId: string,
    tracker: DeliveryTrackerDocument,
    asker: { id: number; first_name: string } | undefined,
    replyToMessageId?: number,
  ): Promise<void> {
    const api = this.telegram.bot?.api;
    if (!api) return;
    const code = tracker.providerMeta?.displayCode || tracker.trackingCode;
    // ForceReply is selective: only the person who asked (mentioned here)
    // gets the reply box. Others can still answer by replying manually.
    const mention = asker
      ? `<a href="tg://user?id=${asker.id}">${this.fmt.escape(asker.first_name)}</a>, `
      : '';
    const sent = await api.sendMessage(
      chatId,
      `✏️ ${mention}ghi chú cho <code>${this.fmt.escape(code)}</code>?\nTrả lời tin nhắn này bằng tên món hàng, hoặc gửi <code>-</code> để giữ nguyên.`,
      {
        parse_mode: 'HTML',
        reply_parameters: replyToMessageId
          ? { message_id: replyToMessageId, allow_sending_without_reply: true }
          : undefined,
        reply_markup: {
          force_reply: true,
          selective: true,
          input_field_placeholder: 'Ví dụ: Tai nghe Sony',
        },
      },
    );
    this.put(this.prompts, `${chatId}:${sent.message_id}`, {
      trackerId: String((tracker as any)._id),
      expires: Date.now() + MEMORY_TTL_MS,
    });
  }

  /** Tracker a reply answers, if the replied message is one of our prompts. */
  promptFor(chatId: string, repliedMessageId: number): string | null {
    const prompt = this.prompts.get(`${chatId}:${repliedMessageId}`);
    if (!prompt || prompt.expires < Date.now()) return null;
    return prompt.trackerId;
  }

  /** Answered: forget it and delete the question, so no reply box lingers. */
  async closePrompt(chatId: string, messageId: number): Promise<void> {
    this.prompts.delete(`${chatId}:${messageId}`);
    await this.telegram.bot?.api
      .deleteMessage(chatId, messageId)
      .catch(() => undefined);
  }

  /** null = keep the current remark. */
  parseRemarkReply(text: string): string | null {
    const value = text.trim();
    if (!value || SKIP_REMARK.has(value.toLowerCase())) return null;
    return value.slice(0, REMARK_MAX_LENGTH);
  }

  /** Save a remark and show it on the QR message of this chat. */
  async setRemark(
    tracker: DeliveryTrackerDocument,
    remark: string,
    chatId: string,
  ): Promise<DeliveryTrackerDocument> {
    const updated =
      (await this.trackerService.updateRemark(
        tracker.trackingCode,
        tracker.ownerId,
        remark,
      )) ?? tracker;
    await this.refreshQrMessage(chatId, updated);
    return updated;
  }

  private put<T extends { expires: number }>(
    map: Map<string, T>,
    key: string,
    value: T,
  ): void {
    if (map.size >= MAX_ENTRIES) {
      const now = Date.now();
      for (const [k, v] of map) if (v.expires < now) map.delete(k);
      // Still full: drop the oldest entries (Map keeps insertion order).
      for (const k of map.keys()) {
        if (map.size < MAX_ENTRIES) break;
        map.delete(k);
      }
    }
    map.set(key, value);
  }
}

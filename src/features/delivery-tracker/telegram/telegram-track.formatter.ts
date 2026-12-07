import { Injectable } from '@nestjs/common';
import { InlineKeyboard } from 'grammy';
import { getTime } from '../../../shared/utils';
import { DeliveryTrackerConstants } from '../delivery-tracker.constants';
import {
  DeliveryProvider,
  DeliveryStatus,
  ITrackingRecord,
} from '../delivery-tracker.types';
import { DeliveryTrackerDocument } from '../schemas/delivery-tracker.schema';
import { MILESTONE_STATUSES } from './telegram-notify-settings.service';

const STATUS_VI: Record<DeliveryStatus, string> = {
  [DeliveryStatus.PENDING]: 'Chờ lấy hàng',
  [DeliveryStatus.INTERNATIONAL_PROCESSING]: 'Xử lý quốc tế',
  [DeliveryStatus.CROSS_BORDER_TRANSIT]: 'Vận chuyển quốc tế',
  [DeliveryStatus.CUSTOMS_CLEARANCE]: 'Thông quan',
  [DeliveryStatus.IN_TRANSIT]: 'Đang vận chuyển',
  [DeliveryStatus.OUT_FOR_DELIVERY]: 'Đang giao hàng',
  [DeliveryStatus.DELIVERED]: 'Đã giao',
  [DeliveryStatus.RETURNED]: 'Hoàn hàng',
  [DeliveryStatus.CANCELLED]: 'Đã hủy',
  [DeliveryStatus.FAILED]: 'Giao thất bại',
};

const PROGRESS_STEPS = ['Tạo đơn', 'Vận chuyển', 'Đang giao', 'Đã giao'];

/** Step index of a status on the progress line; -1 for failed outcomes. */
const PROGRESS_INDEX: Record<DeliveryStatus, number> = {
  [DeliveryStatus.PENDING]: 0,
  [DeliveryStatus.INTERNATIONAL_PROCESSING]: 1,
  [DeliveryStatus.CROSS_BORDER_TRANSIT]: 1,
  [DeliveryStatus.CUSTOMS_CLEARANCE]: 1,
  [DeliveryStatus.IN_TRANSIT]: 1,
  [DeliveryStatus.OUT_FOR_DELIVERY]: 2,
  [DeliveryStatus.DELIVERED]: 4, // past the last step: all done
  [DeliveryStatus.RETURNED]: -1,
  [DeliveryStatus.CANCELLED]: -1,
  [DeliveryStatus.FAILED]: -1,
};

const MESSAGE_LIMIT = 4096;
export const LIST_PAGE_SIZE = 10;

/** Callback data prefixes (Telegram allows 64 bytes; ids are 24 chars). */
export const CB = {
  info: 't:i:',
  refresh: 't:r:',
  untrackAsk: 't:u:',
  untrackYes: 't:y:',
  keyboard: 't:k:',
  page: 't:l:',
  remark: 't:e:',
  qr: 't:q:',
  qrTrack: 'q:t:',
} as const;

/** Telegram HTML messages and keyboards for the delivery tracker (Vietnamese). */
@Injectable()
export class TelegramTrackFormatter {
  escape(text: string | number | null | undefined): string {
    return String(text ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /** Bold title linking to the carrier's tracking page when there is one. */
  private titleLink(tracker: DeliveryTrackerDocument, text: string): string {
    const bold = `<b>${text}</b>`;
    return tracker.trackingUrl
      ? `<a href="${this.escape(tracker.trackingUrl)}">${bold}</a>`
      : bold;
  }

  /**
   * Telegram date_time entity: rendered in each reader's own timezone and
   * locale (`d`/`t` short date/time, `w` weekday, `r` relative). The fallback
   * text, in the bot's timezone, shows on clients without support.
   */
  private time(unixSeconds: number, format: string, fallback: string): string {
    return `<tg-time unix="${Math.floor(unixSeconds)}" format="${format}">${this.escape(fallback)}</tg-time>`;
  }

  statusLabel(status: DeliveryStatus): string {
    const emoji = DeliveryTrackerConstants.STATUS_EMOJI[status] ?? '📦';
    return `${emoji} ${STATUS_VI[status] ?? status}`;
  }

  /** `✅ Tạo đơn › 🔵 Vận chuyển › ⚪ Đang giao › ⚪ Đã giao` */
  progress(status: DeliveryStatus): string {
    const current = PROGRESS_INDEX[status] ?? 0;
    if (current < 0) return `<b>${this.statusLabel(status)}</b>`;
    return PROGRESS_STEPS.map((step, i) => {
      if (i < current) return `✅ ${step}`;
      if (i === current) return `🔵 <b>${step}</b>`;
      return `⚪ ${step}`;
    }).join(' › ');
  }

  /** Title block: remark, code (tap to copy), carrier and where it was registered. */
  header(tracker: DeliveryTrackerDocument, status?: DeliveryStatus): string {
    const resolved = status ?? tracker.lastKnownStatus;
    const emoji = DeliveryTrackerConstants.STATUS_EMOJI[resolved] ?? '📦';
    const displayCode =
      tracker.providerMeta?.displayCode || tracker.trackingCode;
    const source = tracker.source === 'telegram' ? 'Telegram' : 'Discord';
    return [
      `${emoji} ${this.titleLink(tracker, this.escape(tracker.remark))}`,
      `<code>${this.escape(displayCode)}</code> · ${this.escape(tracker.provider)} · <i>nguồn ${source}</i>`,
    ].join('\n');
  }

  /** One-line reference used in confirmations. */
  short(tracker: DeliveryTrackerDocument): string {
    const displayCode =
      tracker.providerMeta?.displayCode || tracker.trackingCode;
    return `${this.titleLink(tracker, this.escape(tracker.remark))} (<code>${this.escape(displayCode)}</code>)`;
  }

  /** Push notification for one new carrier event. */
  update(
    tracker: DeliveryTrackerDocument,
    record: ITrackingRecord,
    status: DeliveryStatus,
  ): string {
    // Compact on purpose: groups tracking many orders get a lot of these.
    // The full card (progress, history) is one tap away on 📜.
    const emoji = DeliveryTrackerConstants.STATUS_EMOJI[status] ?? '📦';
    const code = tracker.providerMeta?.displayCode || tracker.trackingCode;
    // The carrier's description already says what happened, so no separate
    // status label: the emoji carries the status at a glance.
    const event = this.escape(
      this.truncate(record.description || record.status, 160),
    );
    // Two light lines: the remark names the order (the code is one tap away
    // in 📜), the event reads as a sub-line with a quiet timestamp.
    const title = this.escape(
      tracker.remark && tracker.remark !== code ? tracker.remark : code,
    );
    // Time up front (date_time entity: highlighted, in the reader's own
    // timezone) balances the short title line against the long event line.
    // The title opens the carrier's tracking page.
    const lines = [
      `${emoji} ${this.eventTime(record.timestamp)} ${this.titleLink(tracker, title)}`,
      // Milestones (out for delivery, delivered, failed…) stand out in bold.
      `└ ${MILESTONE_STATUSES.has(status) ? `<b>${event}</b>` : event}${this.whereSuffix(record.location, record.description)}`,
    ];
    if (record.reason) {
      lines.push(
        `   ⚠️ <i>${this.escape(this.truncate(record.reason, 120))}</i>`,
      );
    }
    return lines.join('\n');
  }

  /** ` → DN Mega SOC` (heading to) or ` @ Bưu cục X` (currently at). */
  private whereSuffix(
    location: string | null | undefined,
    description?: string | null,
  ): string {
    if (!location) return '';
    // SPX descriptions often already name the hub: don't repeat it.
    const name = location.replace(/^→\s*/, '').trim().toLowerCase();
    if (name && description?.toLowerCase().includes(name)) return '';
    const text = this.escape(this.truncate(location.replace(/^→\s*/, ''), 30));
    return location.startsWith('→') ? ` <i>→ ${text}</i>` : ` <i>@ ${text}</i>`;
  }

  /**
   * Time only (`05:38`) for today's events, which is nearly every update;
   * older ones also get the date. Kept short so the remark is not pushed
   * to the next line.
   */
  private eventTime(unixSeconds: number): string {
    const day = (t: number) =>
      getTime(new Date(t * 1000), DeliveryTrackerConstants.TIMEZONE, 'DD/MM');
    return day(unixSeconds) === day(Date.now() / 1000)
      ? this.time(unixSeconds, 't', this.shortTime(unixSeconds).slice(0, 5))
      : this.time(unixSeconds, 'dt', this.shortTime(unixSeconds));
  }

  /** `18:07 05/12` */
  private shortTime(unixSeconds: number): string {
    return getTime(
      new Date(unixSeconds * 1000),
      DeliveryTrackerConstants.TIMEZONE,
      'HH:mm DD/MM',
    );
  }

  private truncate(text: string, max: number): string {
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
  }

  /** Full card: latest event plus the history in a collapsed quote. */
  info(tracker: DeliveryTrackerDocument, note?: string): string {
    const parts = [
      ...(note ? [note, ''] : []),
      this.header(tracker),
      '',
      this.progress(tracker.lastKnownStatus),
    ];
    const [latest, ...older] = tracker.records;
    if (!latest) {
      parts.push(
        '',
        '⏳ Hãng vận chuyển chưa có cập nhật, bot sẽ tự kiểm tra.',
      );
      return parts.join('\n');
    }
    parts.push('', this.recordBlock(tracker, latest));
    if (tracker.isEnded || tracker.isFailed) {
      parts.push('', '🏁 Đơn đã kết thúc, bot ngừng theo dõi.');
    }

    // History: as many older events as fit in one message.
    const base = parts.join('\n');
    const lines: string[] = [];
    let length = base.length + 60;
    for (const r of older.slice(
      0,
      DeliveryTrackerConstants.HISTORY_RECORDS_LIMIT,
    )) {
      const line = `${this.time(r.timestamp, 'dt', this.formatTimestamp(r.timestamp))} · <b>${this.escape(r.status)}</b>\n${this.escape(r.description)}${r.location ? ` · <i>${this.escape(r.location)}</i>` : ''}`;
      if (length + line.length + 1 > MESSAGE_LIMIT) break;
      lines.push(line);
      length += line.length + 1;
    }
    if (!lines.length) return base;
    return `${base}\n\n📜 <b>Lịch sử</b>\n<blockquote expandable>${lines.join('\n\n')}</blockquote>`;
  }

  list(
    trackers: DeliveryTrackerDocument[],
    page: number,
    isGroup = false,
  ): string {
    if (!trackers.length) {
      return `📭 ${isGroup ? 'Nhóm' : 'Bạn'} chưa theo dõi đơn nào.
Gửi /track <code>MÃ_VẬN_ĐƠN ghi chú</code> để bắt đầu.`;
    }
    const pages = Math.ceil(trackers.length / LIST_PAGE_SIZE);
    const start = page * LIST_PAGE_SIZE;
    const lines = trackers.slice(start, start + LIST_PAGE_SIZE).map((t, i) => {
      const emoji =
        DeliveryTrackerConstants.STATUS_EMOJI[t.lastKnownStatus] ?? '📦';
      const code = t.providerMeta?.displayCode || t.trackingCode;
      return `<b>${start + i + 1}.</b> ${emoji} ${this.titleLink(t, this.escape(t.remark))}\n     <code>${this.escape(code)}</code> · ${this.escape(t.provider)} · ${STATUS_VI[t.lastKnownStatus] ?? ''}`;
    });
    const footer = pages > 1 ? `\n\nTrang ${page + 1}/${pages}` : '';
    return `📋 <b>${isGroup ? 'Đơn của nhóm' : 'Đơn của bạn'}</b> (${trackers.length})\n\n${lines.join('\n')}\n\nBấm số để xem chi tiết.${footer}`;
  }

  // ─── Keyboards ────────────────────────────────────────────────

  trackerKeyboard(tracker: DeliveryTrackerDocument): InlineKeyboard {
    const id = String((tracker as any)._id);
    const kb = new InlineKeyboard();
    if (tracker.trackingUrl) kb.url('🔗 Trang hãng', tracker.trackingUrl);
    // The code is copyable in the card itself; QR is what people scan at
    // the pickup point.
    kb.text('🔳 Mã QR', CB.qr + id);
    kb.text('✏️ Ghi chú', CB.remark + id).row();
    if (!tracker.isEnded && !tracker.isFailed) {
      kb.text('🔄 Làm mới', CB.refresh + id);
    }
    kb.text('📜 Chi tiết', CB.info + id);
    kb.text('🔕 Bỏ theo dõi', CB.untrackAsk + id);
    return kb;
  }

  confirmUntrackKeyboard(id: string): InlineKeyboard {
    return new InlineKeyboard()
      .text('✅ Bỏ theo dõi', CB.untrackYes + id)
      .text('↩️ Không', CB.keyboard + id);
  }

  listKeyboard(trackers: DeliveryTrackerDocument[], page: number) {
    const pages = Math.ceil(trackers.length / LIST_PAGE_SIZE);
    const start = page * LIST_PAGE_SIZE;
    const kb = new InlineKeyboard();
    trackers.slice(start, start + LIST_PAGE_SIZE).forEach((t, i) => {
      kb.text(String(start + i + 1), CB.info + String((t as any)._id));
      if (i % 5 === 4) kb.row();
    });
    if (pages > 1) {
      kb.row();
      if (page > 0) kb.text('◀️ Trước', CB.page + (page - 1));
      if (page < pages - 1) kb.text('Sau ▶️', CB.page + (page + 1));
    }
    return kb;
  }

  // ─── Lifecycle notices ────────────────────────────────────────

  displaySwap(
    tracker: DeliveryTrackerDocument,
    newDisplayCode: string,
  ): string {
    return `🔄 ${this.short(tracker)} giờ được theo dõi bằng mã mới <code>${this.escape(newDisplayCode)}</code>.`;
  }

  stale(tracker: DeliveryTrackerDocument): string {
    return `⚠️ ${this.short(tracker)} đã ${DeliveryTrackerConstants.STALE_WARNING_DAYS}+ ngày không có cập nhật. Nếu không cần nữa, bấm 🔕 hoặc gửi /untrack.`;
  }

  autoFailed(tracker: DeliveryTrackerDocument, days: number): string {
    return `❌ ${this.short(tracker)} đã tự đóng sau ${days} ngày không có cập nhật.`;
  }

  // ─── Internals ────────────────────────────────────────────────

  private recordBlock(
    tracker: DeliveryTrackerDocument,
    record: ITrackingRecord,
  ): string {
    const lines = [`📌 <b>${this.escape(record.status)}</b>`];
    if (record.description) lines.push(this.escape(record.description));
    if (record.reason) lines.push(`⚠️ ${this.escape(record.reason)}`);
    if (record.location) lines.push(`📍 ${this.escape(record.location)}`);
    if (
      tracker.provider === DeliveryProvider.LEX &&
      record.rawData?.shippingProvider
    ) {
      lines.push(`🚚 ${this.escape(record.rawData.shippingProvider)}`);
    }
    lines.push(
      `🕒 ${this.time(record.timestamp, 'wdt', this.formatTimestamp(record.timestamp))}`,
    );
    // Quoted so the latest event stands out from the collapsed history.
    return `<blockquote>${lines.join('\n')}</blockquote>`;
  }

  private formatTimestamp(unixSeconds: number): string {
    return getTime(
      new Date(unixSeconds * 1000),
      DeliveryTrackerConstants.TIMEZONE,
      'DD/MM/YYYY HH:mm',
    );
  }
}

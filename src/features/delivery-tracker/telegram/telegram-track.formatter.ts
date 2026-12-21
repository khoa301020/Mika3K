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

const PROGRESS_STEPS = [
  'Tạo đơn',
  'Lấy hàng',
  'Vận chuyển',
  'Đang giao',
  'Đã giao',
];

/** Step index of a status on the progress line; -1 for failed outcomes. */
const PROGRESS_INDEX: Record<DeliveryStatus, number> = {
  [DeliveryStatus.PENDING]: 0,
  [DeliveryStatus.INTERNATIONAL_PROCESSING]: 2,
  [DeliveryStatus.CROSS_BORDER_TRANSIT]: 2,
  [DeliveryStatus.CUSTOMS_CLEARANCE]: 2,
  [DeliveryStatus.IN_TRANSIT]: 2,
  [DeliveryStatus.OUT_FOR_DELIVERY]: 3,
  [DeliveryStatus.DELIVERED]: 4,
  [DeliveryStatus.RETURNED]: -1,
  [DeliveryStatus.CANCELLED]: -1,
  [DeliveryStatus.FAILED]: -1,
};

const MESSAGE_LIMIT = 4096;
const NBSP = '\u00a0';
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
  mutePickup: 't:m:',
  qrTrack: 'q:t:',
} as const;

/**
 * Lines as a staircase: each one a step further in, behind `└`.
 * Rich HTML collapses spaces, so the indent is non-breaking.
 */
export function stairs(lines: string[]): string {
  return lines
    .map((l, i) => (i === 0 ? l : `${NBSP.repeat(3 * (i - 1))}└ ${l}`))
    .join('<br/>');
}

/** Unix seconds of a tracker's latest carrier event (0 when none). */
export function lastUpdateOf(t: DeliveryTrackerDocument): number {
  return t.records?.[0]?.timestamp ?? 0;
}

/** /list order: most recently updated first. */
export function byLastUpdate(
  a: DeliveryTrackerDocument,
  b: DeliveryTrackerDocument,
): number {
  return lastUpdateOf(b) - lastUpdateOf(a);
}

/** Telegram rich HTML (Bot API 10.1 rich messages) and keyboards for the delivery tracker (Vietnamese). */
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
  private titleLink(
    tracker: DeliveryTrackerDocument,
    text: string,
    bold = true,
  ): string {
    const label = bold ? `<b>${text}</b>` : text;
    return tracker.trackingUrl
      ? `<a href="${this.escape(tracker.trackingUrl)}">${label}</a>`
      : label;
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

  /**
   * Steps reached so far as a staircase, ending at the current one:
   * `✅ Tạo đơn` / `└ ✅ Lấy hàng` / `   └ 🚚 <b>Vận chuyển</b>`.
   */
  progress(status: DeliveryStatus): string {
    const current = PROGRESS_INDEX[status] ?? 0;
    if (current < 0) return `<b>${this.statusLabel(status)}</b>`;
    const emoji = DeliveryTrackerConstants.STATUS_EMOJI[status] ?? '📦';
    return stairs([
      ...PROGRESS_STEPS.slice(0, current).map((step) => `✅ ${step}`),
      `${emoji} <b>${PROGRESS_STEPS[current]}</b>`,
    ]);
  }

  /** Title block: remark (heading), code (tap to copy), carrier, source. */
  header(tracker: DeliveryTrackerDocument, status?: DeliveryStatus): string {
    const resolved = status ?? tracker.lastKnownStatus;
    const emoji = DeliveryTrackerConstants.STATUS_EMOJI[resolved] ?? '📦';
    const displayCode =
      tracker.providerMeta?.displayCode || tracker.trackingCode;
    const source = tracker.source === 'telegram' ? 'Telegram' : 'Discord';
    return (
      `<h3>${emoji} ${this.titleLink(tracker, this.escape(tracker.remark), false)}</h3>` +
      `<p><code>${this.escape(displayCode)}</code> · ${this.escape(tracker.provider)} · <i>nguồn ${source}</i></p>`
    );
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
    const where = this.where(record.location, record.description);
    const steps = [
      `${emoji} ${this.eventTime(record.timestamp)} ${this.titleLink(tracker, title)}`,
      // Milestones (out for delivery, delivered, failed…) stand out in bold.
      // Heading-to stays on the event line, the current place gets a step.
      `${MILESTONE_STATUSES.has(status) ? `<b>${event}</b>` : event}${where?.heading ? ` <i>${where.text}</i>` : ''}`,
    ];
    if (where && !where.heading) steps.push(`<i>${where.text}</i>`);
    if (record.reason) {
      steps.push(`⚠️ <i>${this.escape(this.truncate(record.reason, 120))}</i>`);
    }
    return `<p>${stairs(steps)}</p>`;
  }

  /** `→ DN Mega SOC` (heading to) or `@ Bưu cục X` (currently at). */
  private where(
    location: string | null | undefined,
    description?: string | null,
  ): { text: string; heading: boolean } | null {
    if (!location) return null;
    // SPX descriptions often already name the hub: don't repeat it.
    const name = location.replace(/^→\s*/, '').trim().toLowerCase();
    if (name && description?.toLowerCase().includes(name)) return null;
    const text = this.escape(this.truncate(location.replace(/^→\s*/, ''), 30));
    const heading = location.startsWith('→');
    return { text: heading ? `→ ${text}` : `@ ${text}`, heading };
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

  /** Full card: progress staircase, latest event, collapsible history. */
  info(tracker: DeliveryTrackerDocument, note?: string): string {
    const parts = [
      ...(note ? [`<p>${note}</p>`] : []),
      this.header(tracker),
      `<p>${this.progress(tracker.lastKnownStatus)}</p>`,
    ];
    const [latest, ...older] = tracker.records;
    if (!latest) {
      parts.push(
        '<aside>⏳ Hãng vận chuyển chưa có cập nhật, bot sẽ tự kiểm tra.</aside>',
      );
      return parts.join('');
    }
    parts.push(this.recordBlock(tracker, latest));
    if (tracker.isEnded || tracker.isFailed) {
      parts.push('<footer>🏁 Đơn đã kết thúc, bot ngừng theo dõi.</footer>');
    }

    // History: as many older events as fit in one message.
    const base = parts.join('');
    const rows: string[] = [];
    let length = base.length + 200;
    for (const r of older.slice(
      0,
      DeliveryTrackerConstants.HISTORY_RECORDS_LIMIT,
    )) {
      const row = `<tr><td>${this.time(r.timestamp, 'dt', this.formatTimestamp(r.timestamp))}</td><td><b>${this.escape(r.status)}</b>${r.description ? `<br/>${this.escape(r.description)}` : ''}${r.location ? `<br/><i>${this.escape(r.location)}</i>` : ''}</td></tr>`;
      if (length + row.length > MESSAGE_LIMIT) break;
      rows.push(row);
      length += row.length;
    }
    if (!rows.length) return base;
    return `${base}<details><summary>📜 Lịch sử (${rows.length})</summary><table bordered striped compact><tr><th>Thời gian</th><th>Sự kiện</th></tr>${rows.join('')}</table></details>`;
  }

  list(
    trackers: DeliveryTrackerDocument[],
    page: number,
    isGroup = false,
  ): string {
    if (!trackers.length) {
      return `<p>📭 ${isGroup ? 'Nhóm' : 'Bạn'} chưa theo dõi đơn nào.<br/>Gửi /track <code>MÃ_VẬN_ĐƠN ghi chú</code> để bắt đầu.</p>`;
    }
    const pages = Math.ceil(trackers.length / LIST_PAGE_SIZE);
    const start = page * LIST_PAGE_SIZE;
    const rows = trackers.slice(start, start + LIST_PAGE_SIZE).map((t) => {
      const emoji =
        DeliveryTrackerConstants.STATUS_EMOJI[t.lastKnownStatus] ?? '📦';
      const code = t.providerMeta?.displayCode || t.trackingCode;
      // An emoji alone makes Android draw a tall row: a word joiner and a
      // no-break space after it keep the row at text height.
      return `<tr><td>${emoji}\u2060\u00a0</td><td>${this.titleLink(t, this.escape(t.remark), false)}</td><td><code>${this.escape(code)}</code></td><td>${this.lastUpdate(t)}</td></tr>`;
    });
    const footer = pages > 1 ? ` · Trang ${page + 1}/${pages}` : '';
    return (
      `<h3>📋 ${isGroup ? 'Đơn của nhóm' : 'Đơn của bạn'} (${trackers.length})</h3>` +
      `<table bordered striped compact><tr><th>#</th><th>Ghi chú</th><th>Mã</th><th>Cập nhật</th></tr>${rows.join('')}</table>` +
      `<footer>Mới nhất ở trên · Bấm nút để xem chi tiết${footer}</footer>`
    );
  }

  /** Time of the latest carrier event: time today, date otherwise. */
  private lastUpdate(t: DeliveryTrackerDocument): string {
    const ts = lastUpdateOf(t);
    if (!ts) return '–';
    const day = (x: number) =>
      getTime(new Date(x * 1000), DeliveryTrackerConstants.TIMEZONE, 'DD/MM');
    return day(ts) === day(Date.now() / 1000)
      ? this.time(ts, 't', this.shortTime(ts).slice(0, 5))
      : this.time(ts, 'd', day(ts));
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
    const shown = trackers.slice(start, start + LIST_PAGE_SIZE);
    shown.forEach((t, i) => {
      const emoji =
        DeliveryTrackerConstants.STATUS_EMOJI[t.lastKnownStatus] ?? '📦';
      const label = t.remark || t.providerMeta?.displayCode || t.trackingCode;
      kb.text(
        `${emoji} ${label.length > 24 ? `${label.slice(0, 23)}…` : label}`,
        CB.info + String((t as any)._id),
      );
      if (i % 2 === 1 && i < shown.length - 1) kb.row();
    });
    if (pages > 1) {
      kb.row();
      if (page > 0) kb.text('« Trước', CB.page + (page - 1));
      if (page < pages - 1) kb.text('Sau »', CB.page + (page + 1));
    }
    return kb;
  }

  // ─── Lifecycle notices ────────────────────────────────────────

  displaySwap(
    tracker: DeliveryTrackerDocument,
    newDisplayCode: string,
  ): string {
    return `<aside>🔄 ${this.short(tracker)} giờ được theo dõi bằng mã mới <code>${this.escape(newDisplayCode)}</code>.</aside>`;
  }

  stale(tracker: DeliveryTrackerDocument): string {
    return `<aside>⚠️ ${this.short(tracker)} đã <b>${DeliveryTrackerConstants.STALE_WARNING_DAYS}+ ngày</b> không có cập nhật.<br/>Nếu không cần nữa, bấm 🔕 hoặc gửi /untrack.</aside>`;
  }

  awaitingPickup(tracker: DeliveryTrackerDocument, days: number): string {
    return `<aside>⏳ ${this.short(tracker)} đã <b>${days} ngày</b> từ lúc thêm mã mà đơn vị vận chuyển vẫn chưa lấy hàng.</aside>`;
  }

  pickupReminderKeyboard(tracker: DeliveryTrackerDocument): InlineKeyboard {
    const id = String((tracker as any)._id);
    return new InlineKeyboard()
      .text('🔳 Mã QR', CB.qr + id)
      .text('🔕 Tắt nhắc này', CB.mutePickup + id);
  }

  autoFailed(tracker: DeliveryTrackerDocument, days: number): string {
    return `<aside>❌ ${this.short(tracker)} đã tự đóng sau <b>${days} ngày</b> không có cập nhật.</aside>`;
  }

  // ─── Internals ────────────────────────────────────────────────

  private recordBlock(
    tracker: DeliveryTrackerDocument,
    record: ITrackingRecord,
  ): string {
    const lines = [`<b>📌 ${this.escape(record.status)}</b>`];
    if (record.description) lines.push(this.escape(record.description));
    if (record.reason) lines.push(`⚠️ ${this.escape(record.reason)}`);
    const meta: string[] = [];
    if (record.location) meta.push(`📍 ${this.escape(record.location)}`);
    if (
      tracker.provider === DeliveryProvider.LEX &&
      record.rawData?.shippingProvider
    ) {
      meta.push(`🚚 ${this.escape(record.rawData.shippingProvider)}`);
    }
    meta.push(
      `🕒 ${this.time(record.timestamp, 'wdt', this.formatTimestamp(record.timestamp))}`,
    );
    lines.push(meta.join(' · '));
    // A centred notice box so the latest event stands out.
    return `<aside>${lines.join('<br/>')}</aside>`;
  }

  private formatTimestamp(unixSeconds: number): string {
    return getTime(
      new Date(unixSeconds * 1000),
      DeliveryTrackerConstants.TIMEZONE,
      'DD/MM/YYYY HH:mm',
    );
  }
}

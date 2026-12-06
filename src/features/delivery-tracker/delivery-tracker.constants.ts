import { Injectable } from '@nestjs/common';
import { DeliveryStatus } from './delivery-tracker.types';

/**
 * Provider-neutral constants for the delivery tracker feature.
 * Provider-specific values (API URLs, milestone codes, prefixes, polling intervals)
 * live in each provider's own file.
 */
@Injectable()
export class DeliveryTrackerConstants {
  // ─── Lifecycle Thresholds ─────────────────────────────────────
  static readonly STALE_WARNING_DAYS = 10;
  static readonly AUTO_FAIL_DAYS = 60;
  static readonly INITIAL_RECORDS_LIMIT = 3;
  static readonly HISTORY_RECORDS_LIMIT = 10;
  static readonly MAX_HISTORY_RECORDS = 50;
  static readonly TRACK_LIST_PAGE_SIZE = 20;
  static readonly TIMEZONE = 'Asia/Ho_Chi_Minh';

  // ─── Delivery Photo Downloads ─────────────────────────────────
  static readonly PHOTO_MAX_COUNT = 4;
  /** Photos past 8 MB or 15 s are skipped, so a few cannot exhaust 512 MB. */
  static readonly PHOTO_REQUEST = {
    responseType: 'arraybuffer' as const,
    maxContentLength: 8 * 1024 * 1024,
    maxBodyLength: 8 * 1024 * 1024,
    timeout: 15_000,
  };

  // ─── Command Identifiers ──────────────────────────────────────
  static readonly COMMAND_PREFIX_TRACK = 'track';
  static readonly BUTTON_ACCEPT = 'track_accept';
  static readonly BUTTON_REJECT = 'track_reject';

  // ─── Button Labels ────────────────────────────────────────────
  static readonly LABEL_ACCEPT = '✅ Accept';
  static readonly LABEL_REJECT = '❌ Reject';

  // ─── Embed Defaults ───────────────────────────────────────────
  static readonly DEFAULT_BOT_NAME = 'Mika3K';
  static readonly DEFAULT_COLOR = 0x3498db;
  static readonly COLOR_SUCCESS = 0x2ecc71;
  static readonly COLOR_WARNING = 0xf39c12;
  static readonly COLOR_MUTED = 0x95a5a6;

  // ─── Terminal Statuses (provider-neutral) ─────────────────────
  static readonly TERMINAL_STATUSES: DeliveryStatus[] = [
    DeliveryStatus.DELIVERED,
    DeliveryStatus.RETURNED,
    DeliveryStatus.CANCELLED,
    DeliveryStatus.FAILED,
  ];

  // ─── Status Visual Mapping (provider-neutral) ─────────────────
  static readonly STATUS_COLORS: Record<DeliveryStatus, number> = {
    [DeliveryStatus.PENDING]: 0x95a5a6,
    [DeliveryStatus.INTERNATIONAL_PROCESSING]: 0x9b59b6,
    [DeliveryStatus.CROSS_BORDER_TRANSIT]: 0xff69b4,
    [DeliveryStatus.CUSTOMS_CLEARANCE]: 0x1a237e,
    [DeliveryStatus.IN_TRANSIT]: 0x3498db,
    [DeliveryStatus.OUT_FOR_DELIVERY]: 0xf1c40f,
    [DeliveryStatus.DELIVERED]: 0x2ecc71,
    [DeliveryStatus.RETURNED]: 0x8b4513,
    [DeliveryStatus.CANCELLED]: 0x010101,
    [DeliveryStatus.FAILED]: 0xe74c3c,
  };

  static readonly STATUS_EMOJI: Record<DeliveryStatus, string> = {
    [DeliveryStatus.PENDING]: '⏳',
    [DeliveryStatus.INTERNATIONAL_PROCESSING]: '🌐',
    [DeliveryStatus.CROSS_BORDER_TRANSIT]: '✈️',
    [DeliveryStatus.CUSTOMS_CLEARANCE]: '🛂',
    [DeliveryStatus.IN_TRANSIT]: '🚚',
    [DeliveryStatus.OUT_FOR_DELIVERY]: '📦',
    [DeliveryStatus.DELIVERED]: '✅',
    [DeliveryStatus.RETURNED]: '↩️',
    [DeliveryStatus.CANCELLED]: '🛑',
    [DeliveryStatus.FAILED]: '❌',
  };
}

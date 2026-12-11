export enum DeliveryStatus {
  PENDING = 'PENDING',
  INTERNATIONAL_PROCESSING = 'INTERNATIONAL_PROCESSING',
  CROSS_BORDER_TRANSIT = 'CROSS_BORDER_TRANSIT',
  CUSTOMS_CLEARANCE = 'CUSTOMS_CLEARANCE',
  IN_TRANSIT = 'IN_TRANSIT',
  OUT_FOR_DELIVERY = 'OUT_FOR_DELIVERY',
  DELIVERED = 'DELIVERED',
  RETURNED = 'RETURNED',
  CANCELLED = 'CANCELLED',
  FAILED = 'FAILED',
}

export enum DeliveryProvider {
  SPX = 'SPX',
  JNT = 'J&T',
  /** Legacy: GHN tracking was removed (captcha); kept so old records stay valid. */
  GHN = 'GHN',
  LEX = 'LEX',
}

export interface ITrackingRecord {
  code?: string;
  trackingUrl?: string;
  status: string;
  description: string;
  timestamp: number;
  location: string | null;
  /** Failure or exception reason text (e.g. "package not ready") */
  reason?: string;
  /** Provider-normalized delivery proof photo URLs (downloaded as binary, not sent as links) */
  photoUrls?: string[];
  rawData?: any;
}

/** Where a tracker was registered. Notifications still follow broadcastTargets. */
export type TrackerSource = 'discord' | 'telegram';

/** Error with a stable code, so each platform can word it in its own language. */
export class DeliveryTrackerError extends Error {
  constructor(
    readonly code: 'TRACKER_EXISTS' | 'NOT_LINKED',
    message: string,
  ) {
    super(message);
  }
}

export type BroadcastStatus = 'approved' | 'pending';

export interface IBroadcastTarget {
  userId: string;
  channelId?: string;
  guildId?: string;
  /** Telegram chat to send to (type 'telegram') */
  chatId?: string;
  type: 'dm' | 'channel' | 'telegram';
  status: BroadcastStatus;
  inviteMessageId?: string;
}

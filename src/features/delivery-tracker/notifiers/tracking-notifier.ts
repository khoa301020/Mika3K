import type {
  DeliveryStatus,
  IBroadcastTarget,
  ITrackingRecord,
} from '../delivery-tracker.types';
import type { DeliveryTrackerDocument } from '../schemas/delivery-tracker.schema';

/** A delivery proof photo, already downloaded once and shared by every notifier. */
export interface TrackingPhoto {
  buffer: Buffer;
  filename: string;
}

/** Something the tracker wants to tell a broadcast target or an owner. */
export type TrackingEvent =
  | {
      kind: 'update';
      doc: DeliveryTrackerDocument;
      record: ITrackingRecord;
      status: DeliveryStatus;
      photos: TrackingPhoto[];
    }
  | {
      kind: 'displaySwap';
      doc: DeliveryTrackerDocument;
      newDisplayCode: string;
    }
  | { kind: 'stale'; doc: DeliveryTrackerDocument }
  | { kind: 'autoFailed'; doc: DeliveryTrackerDocument; days: number }
  | { kind: 'awaitingPickup'; doc: DeliveryTrackerDocument; days: number };

/**
 * One chat platform (Discord, Telegram...). The cron only builds events;
 * each notifier decides how they look on its platform.
 */
export interface TrackingNotifier {
  supportsTarget(target: IBroadcastTarget): boolean;
  supportsOwner(ownerId: string): boolean;
  sendToTarget(target: IBroadcastTarget, event: TrackingEvent): Promise<void>;
  sendToOwner(ownerId: string, event: TrackingEvent): Promise<void>;
}

export const TRACKING_NOTIFIERS = Symbol('TRACKING_NOTIFIERS');

/** Owner ids of Telegram users are stored as `tg:<telegram user id>`. */
export const TELEGRAM_OWNER_PREFIX = 'tg:';

/** Trackers owned by a whole Telegram group: `tgc:<chat id>`. */
export const TELEGRAM_GROUP_PREFIX = 'tgc:';

export function isTelegramOwner(ownerId: string): boolean {
  return (
    ownerId.startsWith(TELEGRAM_OWNER_PREFIX) ||
    ownerId.startsWith(TELEGRAM_GROUP_PREFIX)
  );
}

/** Chat to message for a Telegram owner (a user's private chat or the group). */
export function telegramChatOfOwner(ownerId: string): string {
  return ownerId.startsWith(TELEGRAM_GROUP_PREFIX)
    ? ownerId.slice(TELEGRAM_GROUP_PREFIX.length)
    : ownerId.slice(TELEGRAM_OWNER_PREFIX.length);
}

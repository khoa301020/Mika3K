import { Inject, Injectable, Logger } from '@nestjs/common';
import type { IBroadcastTarget } from '../delivery-tracker.types';
import {
  TRACKING_NOTIFIERS,
  TrackingEvent,
  TrackingNotifier,
} from './tracking-notifier';

/** Routes tracker events to the notifier of each target's platform. */
@Injectable()
export class TrackingNotifierService {
  private readonly logger = new Logger(TrackingNotifierService.name);

  constructor(
    @Inject(TRACKING_NOTIFIERS)
    private readonly notifiers: TrackingNotifier[],
  ) {}

  /** Send to every approved target, one after another to keep order. */
  async broadcast(
    targets: IBroadcastTarget[],
    event: TrackingEvent,
    delayMs = 0,
  ): Promise<void> {
    for (const target of targets) {
      if (target.status !== 'approved') continue;
      const notifier = this.notifiers.find((n) => n.supportsTarget(target));
      if (!notifier) continue;
      try {
        await notifier.sendToTarget(target, event);
        if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
      } catch (err) {
        this.logger.warn(
          `Failed to send ${event.kind} to ${target.type}:${target.userId}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  /** Message the tracker's owner; failures (closed DMs, blocked bot) are ignored. */
  async notifyOwner(ownerId: string, event: TrackingEvent): Promise<void> {
    const notifier = this.notifiers.find((n) => n.supportsOwner(ownerId));
    if (!notifier) return;
    try {
      await notifier.sendToOwner(ownerId, event);
    } catch {
      // Owner unreachable
    }
  }
}

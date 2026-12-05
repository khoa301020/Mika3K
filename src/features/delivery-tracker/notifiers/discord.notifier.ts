import { Injectable } from '@nestjs/common';
import { AttachmentBuilder, Client } from 'discord.js';
import { toV2 } from '../../../shared/components-v2';
import { DeliveryTrackerEmbeds } from '../delivery-tracker.embeds';
import type { IBroadcastTarget } from '../delivery-tracker.types';
import {
  TELEGRAM_OWNER_PREFIX,
  TrackingEvent,
  TrackingNotifier,
} from './tracking-notifier';

@Injectable()
export class DiscordTrackingNotifier implements TrackingNotifier {
  constructor(
    private readonly client: Client,
    private readonly trackerEmbeds: DeliveryTrackerEmbeds,
  ) {}

  supportsTarget(target: IBroadcastTarget): boolean {
    return target.type === 'dm' || target.type === 'channel';
  }

  supportsOwner(ownerId: string): boolean {
    return !ownerId.startsWith(TELEGRAM_OWNER_PREFIX);
  }

  async sendToTarget(
    target: IBroadcastTarget,
    event: TrackingEvent,
  ): Promise<void> {
    const payload = this.buildPayload(event);
    if (target.type === 'channel' && target.channelId) {
      const channel = await this.client.channels.fetch(target.channelId);
      if (channel && 'send' in channel) await (channel as any).send(payload);
    } else if (target.type === 'dm') {
      const user = await this.client.users.fetch(target.userId);
      await user.send(payload);
    }
  }

  async sendToOwner(ownerId: string, event: TrackingEvent): Promise<void> {
    const owner = await this.client.users.fetch(ownerId);
    await owner.send(this.buildPayload(event));
  }

  private buildPayload(event: TrackingEvent): any {
    switch (event.kind) {
      case 'update': {
        const embed = this.trackerEmbeds.trackingUpdateEmbed(
          event.doc,
          event.record,
          event.status,
        );
        // A fresh AttachmentBuilder per send: discord.js consumes them.
        const files = event.photos.map(
          (p) => new AttachmentBuilder(p.buffer, { name: p.filename }),
        );
        if (event.photos.length) {
          embed.setImage(`attachment://${event.photos[0].filename}`);
        }
        return toV2({ embeds: [embed], files });
      }
      case 'displaySwap':
        return {
          content: `🔄 **Notice:** Tracking code \`${event.doc.trackingCode}\` (${event.doc.remark}) is now tracked as \`${event.newDisplayCode}\`!`,
        };
      case 'stale':
        return toV2({
          embeds: [this.trackerEmbeds.staleWarningEmbed(event.doc)],
        });
      case 'autoFailed':
        return {
          content: `❌ Tracker \`${event.doc.trackingCode}\` (${event.doc.remark}) has been automatically closed after ${event.days} days without updates.`,
        };
    }
  }
}

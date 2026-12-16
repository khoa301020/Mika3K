import { Injectable } from '@nestjs/common';
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  MessageFlags,
} from 'discord.js';
import { toV2 } from '../../../shared/components-v2';
import { DeliveryTrackerEmbeds } from '../delivery-tracker.embeds';
import type { IBroadcastTarget } from '../delivery-tracker.types';
import {
  discordQuietKey,
  TelegramNotifySettingsService,
} from '../telegram/telegram-notify-settings.service';
import {
  isTelegramOwner,
  TrackingEvent,
  TrackingNotifier,
} from './tracking-notifier';

@Injectable()
export class DiscordTrackingNotifier implements TrackingNotifier {
  constructor(
    private readonly client: Client,
    private readonly trackerEmbeds: DeliveryTrackerEmbeds,
    private readonly quiet: TelegramNotifySettingsService,
  ) {}

  supportsTarget(target: IBroadcastTarget): boolean {
    return target.type === 'dm' || target.type === 'channel';
  }

  supportsOwner(ownerId: string): boolean {
    return !isTelegramOwner(ownerId);
  }

  async sendToTarget(
    target: IBroadcastTarget,
    event: TrackingEvent,
  ): Promise<void> {
    const key =
      target.type === 'channel' && target.channelId
        ? discordQuietKey.channel(target.channelId)
        : discordQuietKey.dm(target.userId);
    const payload = this.buildPayload(event, await this.isSilent(key, event));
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
    const silent = await this.isSilent(discordQuietKey.dm(ownerId), event);
    await owner.send(this.buildPayload(event, silent));
  }

  private isSilent(key: string, event: TrackingEvent): Promise<boolean> {
    return this.quiet.isSilent(key, event).catch(() => false);
  }

  /** `/delivery silent` settings: @silent messages still arrive, no ping. */
  buildPayload(event: TrackingEvent, silent = false): any {
    const flags = silent ? MessageFlags.SuppressNotifications : undefined;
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
        return toV2({ embeds: [embed], files, flags });
      }
      case 'displaySwap':
        return {
          flags,
          content: `🔄 **Notice:** Tracking code \`${event.doc.trackingCode}\` (${event.doc.remark}) is now tracked as \`${event.newDisplayCode}\`!`,
        };
      case 'stale':
        return toV2({
          embeds: [this.trackerEmbeds.staleWarningEmbed(event.doc)],
          flags,
        });
      case 'awaitingPickup':
        return toV2({
          embeds: [
            this.trackerEmbeds.awaitingPickupEmbed(event.doc, event.days),
          ],
          components: [
            new ActionRowBuilder<ButtonBuilder>().addComponents(
              new ButtonBuilder()
                .setCustomId(`track_pickup_mute/${String(event.doc._id)}`)
                .setLabel('Stop these reminders')
                .setEmoji('🔕')
                .setStyle(ButtonStyle.Secondary),
            ),
          ],
          flags,
        });
      case 'autoFailed':
        return {
          flags,
          content: `❌ Tracker \`${event.doc.trackingCode}\` (${event.doc.remark}) has been automatically closed after ${event.days} days without updates.`,
        };
    }
  }
}

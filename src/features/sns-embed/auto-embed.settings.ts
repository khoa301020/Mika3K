import { Injectable, Logger } from '@nestjs/common';
import { InjectModel, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { Channel } from 'discord.js';
import { HydratedDocument, Model } from 'mongoose';

export type AutoEmbedSettingDocument = HydratedDocument<AutoEmbedSetting>;

/** Auto embed switched on or off for a Discord server or one of its channels. */
@Schema({ collection: 'DiscordAutoEmbedSettings', timestamps: true })
export class AutoEmbedSetting {
  @Prop({ required: true, type: String, index: true })
  guildId: string;

  /** A channel id, or the guild id for the whole server. */
  @Prop({ required: true, type: String, unique: true })
  targetId: string;

  @Prop({ required: true, type: Boolean })
  enabled: boolean;
}

export const AutoEmbedSettingSchema =
  SchemaFactory.createForClass(AutoEmbedSetting);

/**
 * Whether links are embedded without being asked (SNS and pixiv cards on
 * Discord). A channel's own setting wins over the server's; default on.
 */
@Injectable()
export class AutoEmbedSettingsService {
  private readonly logger = new Logger(AutoEmbedSettingsService.name);
  /** guildId → (targetId → enabled), so each link does not hit MongoDB. */
  private readonly cache = new Map<string, Map<string, boolean>>();

  constructor(
    @InjectModel(AutoEmbedSetting.name)
    private readonly model: Model<AutoEmbedSettingDocument>,
  ) {}

  /** Every setting of a server, keyed by channel id (or the guild id). */
  async forGuild(guildId: string): Promise<ReadonlyMap<string, boolean>> {
    const cached = this.cache.get(guildId);
    if (cached) return cached;
    const docs = await this.model.find({ guildId }).lean();
    const settings = new Map(docs.map((d) => [d.targetId, d.enabled]));
    this.cache.set(guildId, settings);
    return settings;
  }

  async set(
    guildId: string,
    targetId: string,
    enabled: boolean,
  ): Promise<void> {
    await this.model.updateOne(
      { targetId },
      { $set: { guildId, targetId, enabled } },
      { upsert: true },
    );
    this.cache.delete(guildId);
  }

  /** A thread follows the channel it is in. */
  async isEnabled(channel: Channel): Promise<boolean> {
    if (channel.isDMBased()) return true;
    const channelId = settingChannelId(channel);
    try {
      const settings = await this.forGuild(channel.guildId);
      return settings.get(channelId) ?? settings.get(channel.guildId) ?? true;
    } catch (err) {
      this.logger.warn(`Could not read auto embed settings: ${String(err)}`);
      return true;
    }
  }
}

/** The channel a setting belongs to: a thread's parent, else the channel. */
export const settingChannelId = (channel: Channel): string =>
  (channel.isThread() && channel.parentId) || channel.id;

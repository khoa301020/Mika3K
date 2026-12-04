import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { NotifyChannel, NotifyChannelDocument } from './notify-channel.schema';
import { NotifyType } from './notify-channel.enum';

@Injectable()
export class NotifyChannelService {
  constructor(
    @InjectModel(NotifyChannel.name)
    private readonly notifyChannelModel: Model<NotifyChannelDocument>,
  ) {}

  async isChannelEnabled(
    channelId: string,
    notifyType: NotifyType,
  ): Promise<boolean> {
    return !!(await this.notifyChannelModel.exists({ channelId, notifyType }));
  }

  async enableChannel(
    guildId: string,
    channelId: string,
    notifyType: NotifyType,
  ): Promise<NotifyChannelDocument> {
    return await this.notifyChannelModel.findOneAndUpdate(
      { channelId, notifyType },
      { $set: { guildId, channelId, notifyType } },
      { upsert: true, returnDocument: 'after' },
    );
  }

  async disableChannel(
    channelId: string,
    notifyType: NotifyType,
  ): Promise<void> {
    await this.notifyChannelModel.deleteOne({ channelId, notifyType });
  }

  async findAll(): Promise<NotifyChannelDocument[]> {
    return this.notifyChannelModel.find().lean();
  }

  async findByType(notifyType: NotifyType): Promise<NotifyChannelDocument[]> {
    return this.notifyChannelModel.find({ notifyType }).lean();
  }

  /**
   * Move subscriptions stored under an obsolete notifyType value to `to`,
   * without creating duplicates for channels already subscribed under `to`.
   */
  async renameType(from: string, to: NotifyType): Promise<number> {
    const filter = { notifyType: from as NotifyType };
    const stale = await this.notifyChannelModel.find(filter).lean();
    for (const doc of stale) {
      await this.enableChannel(doc.guildId, doc.channelId, to);
    }
    if (stale.length) await this.notifyChannelModel.deleteMany(filter);
    return stale.length;
  }
}

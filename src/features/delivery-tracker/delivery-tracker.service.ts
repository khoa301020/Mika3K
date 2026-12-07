import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  DeliveryProvider,
  DeliveryStatus,
  DeliveryTrackerError,
} from './delivery-tracker.types';
import type {
  IBroadcastTarget,
  ITrackingRecord,
} from './delivery-tracker.types';
import {
  DeliveryTracker,
  DeliveryTrackerDocument,
} from './schemas/delivery-tracker.schema';
import { isTelegramOwner } from './notifiers/tracking-notifier';

export interface IParsedTrackInput {
  code: string;
  remark: string;
}

@Injectable()
export class DeliveryTrackerService {
  private readonly logger = new Logger(DeliveryTrackerService.name);

  constructor(
    @InjectModel(DeliveryTracker.name)
    private readonly trackerModel: Model<DeliveryTrackerDocument>,
  ) {}

  // ─── Parsing ──────────────────────────────────────────────────

  /** Parse semicolon-separated input: "CODE1 Remark1; CODE2 Remark2" */
  parseTrackInput(input: string): IParsedTrackInput[] {
    return input
      .split(';')
      .map((segment) => segment.trim())
      .filter(Boolean)
      .map((segment) => {
        const parts = segment.split(/\s+/);
        const code = parts[0];
        const remark = parts.slice(1).join(' ') || code;
        return { code, remark };
      });
  }

  // ─── Create / Remove ─────────────────────────────────────────

  /** Atomically create a tracker. Throws if active doc already exists for {code, owner}. */
  async createTracker(
    trackingCode: string,
    trackingUrl: string,
    provider: DeliveryProvider,
    remark: string,
    ownerId: string,
    broadcastTargets: IBroadcastTarget[],
    providerMeta?: Record<string, any>,
  ): Promise<DeliveryTrackerDocument> {
    const existing = (await this.trackerModel
      .findOne({ trackingCode, ownerId, isEnded: false, isFailed: false })
      .lean()) as any;

    if (existing) {
      throw new DeliveryTrackerError(
        'TRACKER_EXISTS',
        `Tracker for \`${trackingCode}\` already exists. Use \`track-edit\` to modify it.`,
      );
    }

    return await this.trackerModel.create({
      trackingCode,
      trackingUrl,
      provider,
      remark,
      ownerId,
      source: isTelegramOwner(ownerId) ? 'telegram' : 'discord',
      broadcastTargets,
      records: [],
      lastKnownStatus: DeliveryStatus.PENDING,
      lastUpdatedAt: new Date(),
      isEnded: false,
      isFailed: false,
      providerMeta: providerMeta || {},
    });
  }

  /** Delete a tracker document (works regardless of ended/failed state) */
  async removeTracker(
    trackingCode: string,
    ownerId: string,
  ): Promise<DeliveryTrackerDocument | null> {
    return await this.trackerModel.findOneAndDelete({ trackingCode, ownerId });
  }

  // ─── Query ────────────────────────────────────────────────────

  /** Get distinct active tracking codes, optionally filtered by provider */
  async getDistinctActiveCodes(provider?: DeliveryProvider): Promise<string[]> {
    const filter: any = { isEnded: false, isFailed: false };
    if (provider) filter.provider = provider;
    return await this.trackerModel.distinct('trackingCode', filter);
  }

  /** Get all active tracker docs for a specific tracking code or alias */
  async getActiveTrackersByCode(
    trackingCode: string,
  ): Promise<DeliveryTrackerDocument[]> {
    return (await this.trackerModel
      .find({
        $or: [{ trackingCode }, { aliasCodes: trackingCode }],
        isEnded: false,
        isFailed: false,
      })
      .lean()) as any;
  }

  /** Get all active trackers, optionally filtered by provider */
  async getActiveTrackers(
    provider?: DeliveryProvider,
  ): Promise<DeliveryTrackerDocument[]> {
    const filter: any = { isEnded: false, isFailed: false };
    if (provider) filter.provider = provider;
    return (await this.trackerModel.find(filter).lean()) as any;
  }

  /** Get trackers owned by a user */
  async getUserTrackers(
    ownerId: string | string[],
    includeEnded = false,
  ): Promise<DeliveryTrackerDocument[]> {
    const filter: any = { ownerId: this.idMatch(ownerId) };
    if (!includeEnded) {
      filter.isEnded = false;
      filter.isFailed = false;
    }
    return (await this.trackerModel.find(filter).lean()) as any;
  }

  /** Get all trackers visible to a user (owned + approved broadcast) */
  async getVisibleTrackers(
    userId: string | string[],
  ): Promise<DeliveryTrackerDocument[]> {
    return (await this.trackerModel
      .find({
        isEnded: false,
        isFailed: false,
        $or: [
          { ownerId: this.idMatch(userId) },
          {
            broadcastTargets: {
              $elemMatch: { userId: this.idMatch(userId), status: 'approved' },
            },
          },
        ],
      })
      .lean()) as any;
  }

  /** Find a tracker visible to a user (owned or approved broadcast), including by alias */
  async getVisibleTrackerByCode(
    trackingCode: string,
    userId: string | string[],
  ): Promise<DeliveryTrackerDocument | null> {
    return (await this.trackerModel
      .findOne({
        $or: [{ trackingCode }, { aliasCodes: trackingCode }],
        $and: [
          {
            $or: [
              { ownerId: this.idMatch(userId) },
              {
                broadcastTargets: {
                  $elemMatch: {
                    userId: this.idMatch(userId),
                    status: 'approved',
                  },
                },
              },
            ],
          },
        ],
      })
      .lean()) as any;
  }

  /** Find a single tracker by code + owner, including by alias */
  async getTrackerByCodeAndOwner(
    trackingCode: string,
    ownerId: string | string[],
  ): Promise<DeliveryTrackerDocument | null> {
    return (await this.trackerModel
      .findOne({
        $or: [{ trackingCode }, { aliasCodes: trackingCode }],
        ownerId: this.idMatch(ownerId),
      })
      .lean()) as any;
  }

  /** Find a single tracker by code (first match), including by alias */
  async getTrackerByCode(
    trackingCode: string,
  ): Promise<DeliveryTrackerDocument | null> {
    return (await this.trackerModel
      .findOne({ $or: [{ trackingCode }, { aliasCodes: trackingCode }] })
      .lean()) as any;
  }

  // ─── Records & Status ────────────────────────────────────────

  /** Append new records (sorted newest-first) and update status for a specific doc */
  async appendRecords(
    trackingCode: string,
    ownerId: string,
    newRecords: ITrackingRecord[],
    newStatus: DeliveryStatus,
  ): Promise<DeliveryTrackerDocument | null> {
    return await this.trackerModel.findOneAndUpdate(
      { trackingCode, ownerId, isEnded: false, isFailed: false },
      {
        $push: {
          records: {
            $each: newRecords,
            $sort: { timestamp: -1 },
          },
        },
        $set: {
          lastKnownStatus: newStatus,
          lastPolledAt: new Date(),
          lastUpdatedAt: new Date(),
        },
      },
      { returnDocument: 'after' },
    );
  }

  /** Update lastPolledAt without new records */
  async touchPolled(trackingCode: string, ownerId: string): Promise<void> {
    await this.trackerModel.updateOne(
      { trackingCode, ownerId, isEnded: false, isFailed: false },
      { $set: { lastPolledAt: new Date() } },
    );
  }

  /** Mark a specific tracker as ended */
  async markEnded(
    trackingCode: string,
    ownerId: string,
    isFailed = false,
  ): Promise<void> {
    await this.trackerModel.updateOne(
      { trackingCode, ownerId, isEnded: false },
      { $set: { isEnded: true, isFailed } },
    );
  }

  /** Mark ALL active docs for a code as ended (terminal fan-out) */
  async markAllEndedByCode(
    trackingCode: string,
    isFailed = false,
  ): Promise<void> {
    await this.trackerModel.updateMany(
      { trackingCode, isEnded: false },
      { $set: { isEnded: true, isFailed } },
    );
  }

  /** Mark a specific tracker as failed */
  async markFailed(trackingCode: string, ownerId: string): Promise<void> {
    await this.trackerModel.updateOne(
      { trackingCode, ownerId },
      { $set: { isFailed: true, isEnded: true } },
    );
  }

  /** Swap a tracking code (e.g. LXB to LEX), keeping the old code as an alias */
  async hardSwapTrackingCode(
    oldCode: string,
    newCode: string,
    ownerId: string,
  ): Promise<DeliveryTrackerDocument | null> {
    return await this.trackerModel.findOneAndUpdate(
      { trackingCode: oldCode, ownerId, isEnded: false },
      {
        $set: { trackingCode: newCode },
        $addToSet: { aliasCodes: oldCode },
      },
      { returnDocument: 'after' },
    );
  }

  // ─── Broadcast Targets ───────────────────────────────────────

  /** Add a broadcast target. Returns error message if duplicate. */
  async addBroadcastTarget(
    trackingCode: string,
    ownerId: string,
    target: IBroadcastTarget,
  ): Promise<{ doc: DeliveryTrackerDocument | null; error?: string }> {
    const tracker = (await this.trackerModel
      .findOne({ trackingCode, ownerId, isEnded: false })
      .lean()) as any;

    if (!tracker) {
      return {
        doc: null,
        error: `No active tracker found for \`${trackingCode}\`.`,
      };
    }

    const existing = (tracker.broadcastTargets as IBroadcastTarget[]).find(
      (t: IBroadcastTarget) =>
        t.type === target.type &&
        (t.type === 'telegram'
          ? t.chatId === target.chatId
          : t.userId === target.userId &&
            (t.type === 'dm' || t.channelId === target.channelId)),
    );

    if (existing) {
      return {
        doc: tracker as DeliveryTrackerDocument,
        error: 'User is already in the broadcast list.',
      };
    }

    const doc = await this.trackerModel.findOneAndUpdate(
      { trackingCode, ownerId, isEnded: false },
      { $push: { broadcastTargets: target } },
      { returnDocument: 'after' },
    );
    return { doc };
  }

  /** Remove a broadcast target by userId */
  async removeBroadcastTarget(
    trackingCode: string,
    ownerId: string,
    targetUserId: string,
  ): Promise<DeliveryTrackerDocument | null> {
    return await this.trackerModel.findOneAndUpdate(
      { trackingCode, ownerId, isEnded: false },
      { $pull: { broadcastTargets: { userId: targetUserId } } },
      { returnDocument: 'after' },
    );
  }

  /** Store the invite message ID for a pending broadcast target */
  async updateInviteMessageId(
    trackingCode: string,
    ownerId: string,
    targetUserId: string,
    messageId: string,
    channelId: string,
  ): Promise<void> {
    await this.trackerModel.updateOne(
      {
        trackingCode,
        ownerId,
        'broadcastTargets.userId': targetUserId,
        'broadcastTargets.status': 'pending',
      },
      {
        $set: {
          'broadcastTargets.$.inviteMessageId': messageId,
          'broadcastTargets.$.channelId': channelId,
        },
      },
    );
  }

  /** Approve a pending broadcast target */
  async approveBroadcastTarget(
    trackingCode: string,
    ownerId: string,
    targetUserId: string,
  ): Promise<DeliveryTrackerDocument | null> {
    return await this.trackerModel.findOneAndUpdate(
      {
        trackingCode,
        ownerId,
        'broadcastTargets.userId': targetUserId,
        'broadcastTargets.status': 'pending',
      },
      { $set: { 'broadcastTargets.$.status': 'approved' } },
      { returnDocument: 'after' },
    );
  }

  /** Update remark for a tracker */
  /**
   * Set a remark. The tracker's own code (tracking or display code) is
   * removed from it, in case it was pasted along; a remark that is nothing
   * but the code leaves the current one unchanged.
   */
  async updateRemark(
    trackingCode: string,
    ownerId: string,
    remark: string,
  ): Promise<DeliveryTrackerDocument | null> {
    const filter = { trackingCode, ownerId, isEnded: false };
    const current = await this.trackerModel.findOne(filter);
    if (!current) return null;
    const cleaned = stripCodes(remark, [
      trackingCode,
      current.providerMeta?.displayCode,
    ]);
    if (!cleaned) return current;
    return await this.trackerModel.findOneAndUpdate(
      filter,
      { $set: { remark: cleaned } },
      { returnDocument: 'after' },
    );
  }

  /** Update providerMeta and optionally trackingUrl for a tracker */
  async updateDisplaySwap(
    trackingCode: string,
    ownerId: string,
    providerMeta: Record<string, any>,
    trackingUrl?: string,
  ): Promise<DeliveryTrackerDocument | null> {
    const $set: any = { providerMeta };
    if (trackingUrl) $set.trackingUrl = trackingUrl;

    return await this.trackerModel.findOneAndUpdate(
      { trackingCode, ownerId, isEnded: false },
      { $set },
      { returnDocument: 'after' },
    );
  }

  // ─── Stale Trackers ──────────────────────────────────────────

  /** Get stale trackers (no updates for N days) */
  async getStaleTrackers(
    staleDays: number,
  ): Promise<DeliveryTrackerDocument[]> {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - staleDays);
    return (await this.trackerModel
      .find({
        isEnded: false,
        isFailed: false,
        lastUpdatedAt: { $lt: cutoff },
      })
      .lean()) as any;
  }

  // ─── Identities & Telegram targets ───────────────────────────

  /** One id, or any of a linked user's ids (Discord id + `tg:` id). */
  private idMatch(ids: string | string[]): string | { $in: string[] } {
    return Array.isArray(ids) ? { $in: ids } : ids;
  }

  /** Active tracker for this code owned by any of these ids (linked accounts). */
  async getActiveTrackerForOwners(
    trackingCode: string,
    ownerIds: string[],
  ): Promise<DeliveryTrackerDocument | null> {
    return (await this.trackerModel
      .findOne({
        $or: [{ trackingCode }, { aliasCodes: trackingCode }],
        ownerId: { $in: ownerIds },
        isEnded: false,
        isFailed: false,
      })
      .lean()) as any;
  }

  /** Active trackers of a Telegram group: owned by it, or notifying it. */
  async getChatTrackers(
    chatId: string,
    groupOwnerId: string,
  ): Promise<DeliveryTrackerDocument[]> {
    return (await this.trackerModel
      .find({
        isEnded: false,
        isFailed: false,
        $or: [
          { ownerId: groupOwnerId },
          {
            broadcastTargets: {
              $elemMatch: { type: 'telegram', chatId, status: 'approved' },
            },
          },
        ],
      })
      .lean()) as any;
  }

  /** Remove one Telegram chat from one tracker's targets. */
  async removeTelegramChatTarget(
    trackingCode: string,
    ownerId: string,
    chatId: string,
  ): Promise<void> {
    await this.trackerModel.updateOne(
      { trackingCode, ownerId },
      { $pull: { broadcastTargets: { type: 'telegram', chatId } } },
    );
  }

  async getTrackerById(id: string): Promise<DeliveryTrackerDocument | null> {
    if (!/^[a-f0-9]{24}$/i.test(id)) return null;
    return (await this.trackerModel.findById(id).lean()) as any;
  }

  /** Drop every target pointing at a Telegram chat (bot blocked or removed). */
  async removeTelegramChatTargets(chatId: string): Promise<number> {
    const res = await this.trackerModel.updateMany(
      { 'broadcastTargets.chatId': chatId },
      { $pull: { broadcastTargets: { type: 'telegram', chatId } } },
    );
    return res.modifiedCount;
  }

  async addTelegramPin(
    trackerId: string,
    chatId: string,
    messageId: number,
  ): Promise<void> {
    await this.trackerModel.updateOne(
      { _id: trackerId },
      { $addToSet: { telegramPins: { chatId, messageId } } },
    );
  }

  async removeTelegramPins(trackerId: string, chatId: string): Promise<void> {
    await this.trackerModel.updateOne(
      { _id: trackerId },
      { $pull: { telegramPins: { chatId } } },
    );
  }

  /** A group became a supergroup: Telegram gave it a new chat id. */
  async migrateTelegramChat(oldChatId: string, newChatId: string) {
    await this.trackerModel.updateMany(
      { 'broadcastTargets.chatId': oldChatId },
      { $set: { 'broadcastTargets.$[t].chatId': newChatId } },
      { arrayFilters: [{ 't.type': 'telegram', 't.chatId': oldChatId }] },
    );
  }
}

/** `remark` without the given codes (any case) and the separators left over. */
export function stripCodes(
  remark: string,
  codes: (string | null | undefined)[],
): string {
  let text = remark;
  for (const code of codes) {
    if (!code) continue;
    const escaped = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    text = text.replace(new RegExp(escaped, 'gi'), ' ');
  }
  return text
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—:;,.|/]+|[\s\-–—:;,.|/]+$/g, '')
    .trim();
}

import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { AnilistMedia } from './anilist.types';
import { stateFromMedia } from './airing.logic';
import {
  AiringAnime,
  AiringAnimeDocument,
  AiringTargetKind,
} from './airing.schema';

export interface AiringTarget {
  kind: AiringTargetKind;
  id: string;
  addedBy: string;
}

@Injectable()
export class AiringService {
  constructor(
    @InjectModel(AiringAnime.name)
    private readonly model: Model<AiringAnimeDocument>,
  ) {}

  /** A user's delay applies to all their DM follows; new ones copy it. */
  private async delayFor(target: AiringTarget): Promise<number> {
    if (target.kind !== 'user') return 0;
    const doc = await this.model
      .findOne(
        { followers: { $elemMatch: { kind: 'user', id: target.id } } },
        { 'followers.$': 1 },
      )
      .lean();
    return doc?.followers?.[0]?.delayMinutes ?? 0;
  }

  /** Returns false when the target already follows the show. */
  async follow(
    media: AnilistMedia,
    target: AiringTarget,
    nowSec = Math.floor(Date.now() / 1000),
  ): Promise<boolean> {
    const base = stateFromMedia(media, nowSec);
    const existing = await this.model.findOne({ anilistId: media.id });
    if (
      existing?.followers.some(
        (f) => f.kind === target.kind && f.id === target.id,
      )
    ) {
      return false;
    }
    const lastAired = existing?.lastAiredEpisode ?? base.lastAiredEpisode;
    const follower = {
      kind: target.kind,
      id: target.id,
      addedBy: target.addedBy,
      delayMinutes: await this.delayFor(target),
      lastNotifiedEpisode: lastAired,
    };
    if (existing) {
      await this.model.updateOne(
        { _id: existing._id },
        { $push: { followers: follower } },
      );
    } else {
      await this.model.updateOne(
        { anilistId: media.id },
        { $setOnInsert: base, $push: { followers: follower } },
        { upsert: true },
      );
    }
    return true;
  }

  async unfollow(anilistId: number, target: Omit<AiringTarget, 'addedBy'>) {
    const res = await this.model.updateOne(
      { anilistId },
      { $pull: { followers: { kind: target.kind, id: target.id } } },
    );
    await this.model.deleteMany({ followers: { $size: 0 } });
    return res.modifiedCount > 0;
  }

  findFollowed(target: Omit<AiringTarget, 'addedBy'>) {
    return this.model
      .find({ followers: { $elemMatch: { kind: target.kind, id: target.id } } })
      .lean<AiringAnime[]>();
  }

  async setDelay(userId: string, minutes: number) {
    const res = await this.model.updateMany(
      { followers: { $elemMatch: { kind: 'user', id: userId } } },
      { $set: { 'followers.$[f].delayMinutes': minutes } },
      { arrayFilters: [{ 'f.kind': 'user', 'f.id': userId }] },
    );
    return res.modifiedCount;
  }

  findAll() {
    return this.model
      .find({ 'followers.0': { $exists: true } })
      .lean<AiringAnime[]>();
  }

  /**
   * Saves a planned state. Followers are written per entry so a follow
   * added while the cron ran is not lost.
   */
  async saveState(prev: AiringAnime, next: AiringAnime) {
    const { followers, ...fields } = next;
    await this.model.updateOne({ anilistId: prev.anilistId }, { $set: fields });
    const kept = new Set(followers.map((f) => `${f.kind}:${f.id}`));
    for (const f of followers) {
      await this.model.updateOne(
        { anilistId: prev.anilistId },
        {
          $max: { 'followers.$[f].lastNotifiedEpisode': f.lastNotifiedEpisode },
        },
        { arrayFilters: [{ 'f.kind': f.kind, 'f.id': f.id }] },
      );
    }
    for (const f of prev.followers) {
      if (kept.has(`${f.kind}:${f.id}`)) continue;
      await this.model.updateOne(
        { anilistId: prev.anilistId },
        { $pull: { followers: { kind: f.kind, id: f.id } } },
      );
    }
    await this.model.deleteOne({
      anilistId: prev.anilistId,
      followers: { $size: 0 },
    });
  }
}

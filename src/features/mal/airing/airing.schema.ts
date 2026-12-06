import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import type { AnilistMediaStatus } from './anilist.types';

export type AiringTargetKind = 'user' | 'channel';

@Schema({ _id: false })
export class AiringFollower {
  @Prop({ required: true, enum: ['user', 'channel'] })
  kind: AiringTargetKind;

  /** Discord user id (DM) or channel id. */
  @Prop({ required: true })
  id: string;

  /** Discord user who set the follow (same as id for DMs). */
  @Prop()
  addedBy?: string;

  /** Minutes to wait after JP airing before alerting. */
  @Prop({ default: 0 })
  delayMinutes: number;

  /** Highest episode already sent: restarts never resend it. */
  @Prop({ default: 0 })
  lastNotifiedEpisode: number;
}
export const AiringFollowerSchema =
  SchemaFactory.createForClass(AiringFollower);

@Schema({ collection: 'AiringAnime', timestamps: true })
export class AiringAnime {
  @Prop({ required: true, unique: true })
  anilistId: number;

  @Prop({ type: Number, default: null })
  idMal: number | null;

  @Prop({ required: true })
  title: string;

  @Prop()
  siteUrl: string;

  @Prop({ type: String, default: null })
  coverImage: string | null;

  @Prop({ type: String })
  status: AnilistMediaStatus;

  @Prop({ type: Number, default: null })
  totalEpisodes: number | null;

  @Prop({ type: Number, default: null })
  nextEpisode: number | null;

  /** Unix seconds of nextEpisode's JP airing. */
  @Prop({ type: Number, default: null })
  nextAiringAt: number | null;

  /** Latest episode seen to have aired and when (unix seconds). */
  @Prop({ default: 0 })
  lastAiredEpisode: number;

  @Prop({ type: Number, default: null })
  lastAiredAt: number | null;

  @Prop({ type: [AiringFollowerSchema], default: [] })
  followers: AiringFollower[];
}

export type AiringAnimeDocument = HydratedDocument<AiringAnime>;
export const AiringAnimeSchema = SchemaFactory.createForClass(AiringAnime);

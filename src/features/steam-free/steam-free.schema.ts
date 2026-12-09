import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type SteamFreeOfferDocument = HydratedDocument<SteamFreeOffer>;

/** A free-to-keep offer already announced (one row per app and end date). */
@Schema({ collection: 'SteamFreeOffers', timestamps: true })
export class SteamFreeOffer {
  @Prop({ required: true, unique: true })
  key: string;

  @Prop({ required: true })
  appId: string;

  @Prop()
  name: string;

  @Prop({ type: Date, default: null })
  endsAt: Date | null;
}

export const SteamFreeOfferSchema =
  SchemaFactory.createForClass(SteamFreeOffer);

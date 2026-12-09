import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

/** A Discord channel or Telegram chat subscribed to BA reminders. */
@Schema({ collection: 'BaReminderSubs', timestamps: true })
export class BaReminderSub {
  @Prop({ required: true, type: String, enum: ['discord', 'telegram'] })
  platform: 'discord' | 'telegram';

  @Prop({ required: true, type: String })
  chatId: string;

  @Prop({ type: String, default: null })
  guildId: string | null;

  /** SchaleDB region names (`Jp`, `Global`). */
  @Prop({ type: [String], default: [] })
  regions: string[];
}
export type BaReminderSubDocument = HydratedDocument<BaReminderSub>;
export const BaReminderSubSchema = SchemaFactory.createForClass(BaReminderSub);
BaReminderSubSchema.index({ platform: 1, chatId: 1 }, { unique: true });

/** One reminder milestone already sent; `_id` is `IReminder.key`. */
@Schema({ collection: 'BaReminderSent', versionKey: false })
export class BaReminderSent {
  @Prop({ type: String, required: true })
  _id: string;

  @Prop({ type: Date, default: () => new Date(), expires: 60 * 24 * 3600 })
  sentAt: Date;
}
export const BaReminderSentSchema =
  SchemaFactory.createForClass(BaReminderSent);

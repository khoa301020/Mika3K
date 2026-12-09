import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import type { ReminderRepeat } from './reminder-time';

export type ReminderDocument = HydratedDocument<Reminder>;
export type ReminderPlatform = 'discord' | 'telegram';

/** One pending reminder. Deleted after it fires, unless it repeats. */
@Schema({ collection: 'Reminders', timestamps: true })
export class Reminder {
  @Prop({ required: true, type: String })
  platform: ReminderPlatform;

  /** Discord user id or Telegram user id of whoever set it. */
  @Prop({ required: true })
  userId: string;

  /** Telegram: display name for mentions in groups. */
  @Prop()
  userName?: string;

  /** Discord channel id (empty for DMs) or Telegram chat id. */
  @Prop()
  channelId?: string;

  @Prop()
  guildId?: string;

  @Prop({ required: true })
  message: string;

  @Prop({ required: true, index: true })
  at: Date;

  @Prop({ type: String })
  repeat?: ReminderRepeat;

  /** Failed deliveries in a row; dropped after a few. */
  @Prop({ default: 0 })
  failures: number;
}

export const ReminderSchema = SchemaFactory.createForClass(Reminder);
ReminderSchema.index({ platform: 1, userId: 1, at: 1 });

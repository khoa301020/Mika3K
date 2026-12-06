import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import type { IHoYoLABUser } from './types/hoyolab';
import type {
  IReminderSettings,
  IReminderState,
} from './hoyolab-reminder.logic';

export type HoyolabDocument = Hoyolab & Document;

@Schema({ collection: 'HoYoLAB', toJSON: { virtuals: true } })
export class Hoyolab {
  @Prop({ required: true, type: String })
  userId: string;

  @Prop({ required: false, type: Date })
  expiresAt?: Date | null;

  @Prop({ type: Array, required: true })
  hoyoUsers: IHoYoLABUser[];

  @Prop({ required: false, default: true, type: Boolean })
  receiveNotify?: boolean;

  @Prop({ required: false, default: true, type: Boolean })
  dailyClaimDmEnabled?: boolean;

  /** Stamina / expedition reminder settings (see hoyolab-reminder.logic). */
  @Prop({ required: false, type: Object, default: undefined })
  reminders?: IReminderSettings;

  /** Per account (`game:uid`) flags so each alert fires once per cycle. */
  @Prop({ required: false, type: Object, default: {} })
  reminderState?: Record<string, IReminderState>;
}

export const HoyolabSchema = SchemaFactory.createForClass(Hoyolab);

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

  /** Where alerts go; default Discord DM. */
  @Prop({ required: false, type: String, default: 'discord' })
  notifyVia?: 'discord' | 'telegram' | 'both' | 'none';

  /** Per-kind overrides of notifyVia: redeem, dailyTasks, stamina, cookie. */
  @Prop({ required: false, type: Object, default: undefined })
  notifyChannels?: Record<string, 'discord' | 'telegram' | 'both' | 'none'>;

  /** Telegram chat id, set by `/hoyolink` after a code from Discord. */
  @Prop({ required: false, type: String, default: null })
  telegramId?: string | null;

  /** Stamina / expedition reminder settings (see hoyolab-reminder.logic). */
  @Prop({ required: false, type: Object, default: undefined })
  reminders?: IReminderSettings;

  /** Per account (`game:uid`) flags so each alert fires once per cycle. */
  @Prop({ required: false, type: Object, default: {} })
  reminderState?: Record<string, IReminderState>;

  /** Endgame reminders sent: `game:uid:mode` → season end (unix s). */
  @Prop({ required: false, type: Object, default: {} })
  endgameNotified?: Record<string, number>;

  /** Auto-redeem: codes with a final answer per account (`game:uid`). */
  @Prop({ required: false, type: Object, default: {} })
  redeemedCodes?: Record<string, string[]>;
}

export const HoyolabSchema = SchemaFactory.createForClass(Hoyolab);

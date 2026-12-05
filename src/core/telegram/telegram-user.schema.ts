import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type TelegramUserStatus = 'pending' | 'approved' | 'blocked';
export type TelegramUserDocument = TelegramUser & Document;

/** Who may use the Telegram bot. The owner approves each new user. */
@Schema({ collection: 'TelegramUsers', timestamps: true })
export class TelegramUser {
  @Prop({ required: true, type: String, unique: true })
  userId: string;

  @Prop({ type: String, default: null })
  username: string | null;

  @Prop({ type: String, default: '' })
  name: string;

  @Prop({ type: String, default: 'pending', index: true })
  status: TelegramUserStatus;
}

export const TelegramUserSchema = SchemaFactory.createForClass(TelegramUser);

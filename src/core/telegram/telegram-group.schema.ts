import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type TelegramGroupDocument = TelegramGroup & Document;

/**
 * Groups the bot is in. A trusted group (the owner added the bot, or ran
 * /trust there) lets every member use the bot in that group without approval.
 */
@Schema({ collection: 'TelegramGroups', timestamps: true })
export class TelegramGroup {
  @Prop({ required: true, type: String, unique: true })
  chatId: string;

  @Prop({ type: String, default: '' })
  title: string;

  @Prop({ type: Boolean, default: false })
  trusted: boolean;

  /** Telegram user who added the bot, when known */
  @Prop({ type: String, default: null })
  addedBy: string | null;
}

export const TelegramGroupSchema = SchemaFactory.createForClass(TelegramGroup);

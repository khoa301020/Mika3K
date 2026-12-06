import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type TelegramChatSettingsDocument = TelegramChatSettings & Document;

/** Per-chat switches for the Telegram bot. */
@Schema({ collection: 'TelegramChatSettings', timestamps: true })
export class TelegramChatSettings {
  @Prop({ required: true, type: String, unique: true })
  chatId: string;

  /** Reply with a QR image to every message containing an SPX code */
  @Prop({ type: Boolean, default: false })
  qrEnabled: boolean;

  /** Send in-transit updates silently; milestones still ring */
  @Prop({ type: Boolean, default: false })
  quietTransit: boolean;

  /** Send every update silently during the night (see QUIET_NIGHT_HOURS) */
  @Prop({ type: Boolean, default: false })
  quietNight: boolean;
}

export const TelegramChatSettingsSchema =
  SchemaFactory.createForClass(TelegramChatSettings);

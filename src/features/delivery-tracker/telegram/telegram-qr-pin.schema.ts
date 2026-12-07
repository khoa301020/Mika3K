import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type TelegramQrPinDocument = TelegramQrPin & Document;

/**
 * A pinned QR message: the code still has to be scanned at the drop-off
 * point. Independent of tracking (codes dropped with --no-tracking are
 * pinned too); unpinned once the carrier has picked the parcel up.
 */
@Schema({ collection: 'TelegramQrPins', timestamps: true })
export class TelegramQrPin {
  @Prop({ required: true, type: String, index: true })
  code: string;

  @Prop({ required: true, type: String })
  chatId: string;

  @Prop({ required: true, type: Number })
  messageId: number;

  createdAt?: Date;
}

export const TelegramQrPinSchema = SchemaFactory.createForClass(TelegramQrPin);
TelegramQrPinSchema.index({ chatId: 1, messageId: 1 }, { unique: true });

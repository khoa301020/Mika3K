import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type AccountLinkDocument = AccountLink & Document;

/** One Discord account linked to one Telegram account. */
@Schema({ collection: 'AccountLinks', timestamps: true })
export class AccountLink {
  @Prop({ required: true, type: String, unique: true })
  discordId: string;

  /** Telegram user id (without the `tg:` prefix) */
  @Prop({ required: true, type: String, unique: true })
  telegramId: string;
}

export const AccountLinkSchema = SchemaFactory.createForClass(AccountLink);

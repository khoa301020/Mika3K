import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectModel, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Composer, Context } from 'grammy';
import { Document, Model } from 'mongoose';
import { TelegramService } from '../../core/telegram';

export type SnsTelegramSettingsDocument = SnsTelegramSettings & Document;

/** Per-chat SNS embed switches on Telegram. */
@Schema({ collection: 'TelegramSnsSettings', timestamps: true })
export class SnsTelegramSettings {
  @Prop({ required: true, type: String, unique: true })
  chatId: string;

  /** Blur NSFW media with the spoiler effect (default on). */
  @Prop({ type: Boolean, default: true })
  nsfwBlur: boolean;
}

export const SnsTelegramSettingsSchema =
  SchemaFactory.createForClass(SnsTelegramSettings);

/** /nsfw on|off: whether NSFW media are blurred in this chat. */
@Injectable()
export class SnsTelegramSettingsService implements OnModuleInit {
  /** chatId → nsfwBlur, so each embed does not hit MongoDB. */
  private readonly cache = new Map<string, boolean>();

  constructor(
    private readonly telegram: TelegramService,
    @InjectModel(SnsTelegramSettings.name)
    private readonly model: Model<SnsTelegramSettingsDocument>,
  ) {}

  onModuleInit(): void {
    if (!this.telegram.enabled) return;
    const c = new Composer<Context>();
    c.command('nsfw', (ctx) => this.toggle(ctx, ctx.match));
    this.telegram.use(c);
  }

  async nsfwBlur(chatId: string): Promise<boolean> {
    const cached = this.cache.get(chatId);
    if (cached !== undefined) return cached;
    const doc = await this.model.findOne({ chatId }).lean();
    const blur = doc?.nsfwBlur ?? true;
    this.cache.set(chatId, blur);
    return blur;
  }

  private async toggle(ctx: Context, arg: string): Promise<void> {
    const chatId = String(ctx.chat!.id);
    const value = (arg ?? '').trim().toLowerCase();
    if (value !== 'on' && value !== 'off') {
      const blur = await this.nsfwBlur(chatId);
      await ctx.reply(
        `🔞 Che ảnh NSFW đang <b>${blur ? 'bật' : 'tắt'}</b> trong chat này.\nDùng /nsfw on hoặc /nsfw off.`,
        { parse_mode: 'HTML' },
      );
      return;
    }
    if (ctx.chat!.type !== 'private') {
      const member = await ctx.getChatMember(ctx.from!.id);
      if (member.status !== 'administrator' && member.status !== 'creator') {
        await ctx.reply('🔒 Chỉ admin của nhóm mới đổi được cài đặt NSFW.');
        return;
      }
    }
    const blur = value === 'on';
    await this.model.updateOne(
      { chatId },
      { $set: { nsfwBlur: blur } },
      { upsert: true },
    );
    this.cache.set(chatId, blur);
    await ctx.reply(
      blur
        ? '🔞 Đã bật: ảnh/video NSFW sẽ bị che (bấm để xem).'
        : '🔓 Đã tắt: ảnh/video NSFW hiện thẳng, không che.',
    );
  }
}

import { Injectable, OnModuleInit } from '@nestjs/common';
import { Composer, Context } from 'grammy';
import { TelegramService } from '../../core/telegram';
import { sendRich } from '../../core/telegram/telegram-rich';
import { telegramText } from './reminder.format';
import { MAX_PER_USER, ReminderService } from './reminder.service';
import { splitWhen } from './reminder-time';

/** /remind <khi nào> <nội dung>, /reminders, /unremind <số> */
@Injectable()
export class ReminderTelegram implements OnModuleInit {
  constructor(
    private readonly telegram: TelegramService,
    private readonly reminders: ReminderService,
  ) {}

  onModuleInit(): void {
    if (!this.telegram.enabled) return;
    const c = new Composer<Context>();
    c.command('remind', (ctx) => this.set(ctx, ctx.match));
    c.command('reminders', (ctx) => this.list(ctx));
    c.command('unremind', (ctx) => this.remove(ctx, ctx.match));
    this.telegram.use(c);
  }

  private reply(ctx: Context, html: string) {
    return sendRich(ctx.api, ctx.chat!.id, html);
  }

  async set(ctx: Context, text: string): Promise<void> {
    const user = ctx.from;
    if (!user || !ctx.chat) return;
    const parsed = text.trim() ? splitWhen(text) : null;
    if (!parsed || !parsed.message) {
      await this.reply(
        ctx,
        telegramText.usage(
          text.trim() ? 'Không hiểu thời gian hoặc thiếu nội dung.' : undefined,
        ),
      );
      return;
    }
    const res = await this.reminders.create({
      platform: 'telegram',
      userId: String(user.id),
      userName: [user.first_name, user.last_name].filter(Boolean).join(' '),
      channelId: String(ctx.chat.id),
      message: parsed.message,
      when: parsed.when,
    });
    if (!res.ok) {
      await this.reply(
        ctx,
        res.reason === 'limit'
          ? `❌ Tối đa ${MAX_PER_USER} nhắc việc. Xoá bớt bằng /unremind.`
          : '❌ Nội dung trống.',
      );
      return;
    }
    await this.reply(ctx, telegramText.created(res.reminder));
  }

  async list(ctx: Context): Promise<void> {
    if (!ctx.from) return;
    const items = await this.reminders.list('telegram', String(ctx.from.id));
    await this.reply(ctx, telegramText.list(items));
  }

  async remove(ctx: Context, text: string): Promise<void> {
    if (!ctx.from) return;
    const n = parseInt(text.trim(), 10);
    const removed =
      n > 0
        ? await this.reminders.removeAt('telegram', String(ctx.from.id), n)
        : null;
    await this.reply(
      ctx,
      removed
        ? telegramText.deleted(removed)
        : '❌ Không có nhắc việc số đó. Xem /reminders.',
    );
  }
}

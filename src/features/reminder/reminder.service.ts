import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Client } from 'discord.js';
import { Model, Types } from 'mongoose';
import { TelegramService } from '../../core/telegram';
import { sendRich } from '../../core/telegram/telegram-rich';
import { discordView, escapeHtml, telegramText } from './reminder.format';
import {
  Reminder,
  ReminderDocument,
  ReminderPlatform,
} from './reminder.schema';
import { nextOccurrence, ParsedWhen } from './reminder-time';

/** Active reminders one person may hold per platform. */
export const MAX_PER_USER = 25;
export const MAX_MESSAGE = 500;
/** Failed deliveries in a row before a reminder is dropped. */
const MAX_FAILURES = 3;
/** Reminders sent per tick (the rest wait a minute). */
const BATCH = 50;

export interface NewReminder {
  platform: ReminderPlatform;
  userId: string;
  userName?: string;
  channelId?: string;
  guildId?: string;
  message: string;
  when: ParsedWhen;
}

export type CreateResult =
  { ok: true; reminder: Reminder } | { ok: false; reason: 'limit' | 'empty' };

@Injectable()
export class ReminderService {
  private readonly logger = new Logger(ReminderService.name);
  private running = false;

  constructor(
    @InjectModel(Reminder.name)
    private readonly model: Model<ReminderDocument>,
    private readonly client: Client,
    private readonly telegram: TelegramService,
  ) {}

  async create(input: NewReminder): Promise<CreateResult> {
    const message = input.message.trim().slice(0, MAX_MESSAGE);
    if (!message) return { ok: false, reason: 'empty' };
    const count = await this.model.countDocuments({
      platform: input.platform,
      userId: input.userId,
    });
    if (count >= MAX_PER_USER) return { ok: false, reason: 'limit' };
    const doc = await this.model.create({
      platform: input.platform,
      userId: input.userId,
      userName: input.userName,
      channelId: input.channelId,
      guildId: input.guildId,
      message,
      at: input.when.at,
      repeat: input.when.repeat,
    });
    return { ok: true, reminder: doc.toObject() };
  }

  /** A person's reminders, soonest first (the order list numbers use). */
  list(platform: ReminderPlatform, userId: string): Promise<Reminder[]> {
    return this.model
      .find({ platform, userId })
      .sort({ at: 1, _id: 1 })
      .lean<Reminder[]>()
      .exec();
  }

  /** Delete the n-th (1-based) reminder of `list()`. */
  async removeAt(
    platform: ReminderPlatform,
    userId: string,
    n: number,
  ): Promise<Reminder | null> {
    const items = await this.model
      .find({ platform, userId })
      .sort({ at: 1, _id: 1 })
      .lean();
    const item = items[n - 1];
    if (!item) return null;
    await this.model.deleteOne({ _id: item._id });
    return item;
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async tick(now = new Date()): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const due = await this.model
        .find({ at: { $lte: now } })
        .sort({ at: 1 })
        .limit(BATCH)
        .lean();
      for (const r of due) await this.fire(r, now);
    } catch (err) {
      this.logger.error(`Reminder tick failed: ${String(err)}`);
    } finally {
      this.running = false;
    }
  }

  private async fire(
    r: Reminder & { _id: Types.ObjectId },
    now: Date,
  ): Promise<void> {
    const next = r.repeat ? nextOccurrence(r.at, r.repeat, now) : null;
    const view = { ...r, at: next ?? r.at };
    try {
      if (r.platform === 'discord') await this.sendDiscord(r, view);
      else await this.sendTelegram(r, view);
    } catch (err) {
      const failures = (r.failures ?? 0) + 1;
      this.logger.warn(
        `Reminder ${String(r._id)} (${r.platform}) failed ${failures}x: ${String(err)}`,
      );
      if (failures >= MAX_FAILURES) {
        await this.model.deleteOne({ _id: r._id });
      } else {
        // Retry next minute.
        await this.model.updateOne({ _id: r._id }, { $set: { failures } });
      }
      return;
    }
    if (next) {
      await this.model.updateOne(
        { _id: r._id },
        { $set: { at: next, failures: 0 } },
      );
    } else {
      await this.model.deleteOne({ _id: r._id });
    }
  }

  /** In the channel it was set in, else the person's DMs. */
  private async sendDiscord(r: Reminder, view: Reminder): Promise<void> {
    const payload = discordView.fired(r.userId, view);
    if (r.channelId) {
      const channel = await this.client.channels
        .fetch(r.channelId)
        .catch(() => null);
      if (channel && 'send' in channel) {
        try {
          await (channel as any).send(payload);
          return;
        } catch {
          // No permission any more: fall through to DMs.
        }
      }
    }
    const user = await this.client.users.fetch(r.userId);
    await user.send(payload);
  }

  private async sendTelegram(r: Reminder, view: Reminder): Promise<void> {
    const api = this.telegram.bot?.api;
    if (!api) throw new Error('Telegram bot disabled');
    const chatId = r.channelId ?? r.userId;
    const mention =
      chatId !== r.userId
        ? `<a href="tg://user?id=${r.userId}">${escapeHtml(r.userName || 'bạn')}</a>`
        : undefined;
    await sendRich(api, chatId, telegramText.fired(view, mention));
  }
}

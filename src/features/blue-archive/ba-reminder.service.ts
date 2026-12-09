import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Cron } from '@nestjs/schedule';
import {
  Client,
  ContainerBuilder,
  MessageFlags,
  SeparatorBuilder,
  TextDisplayBuilder,
} from 'discord.js';
import { sendRich } from '../../core/telegram/telegram-rich';
import { Composer, type Context } from 'grammy';
import { Model } from 'mongoose';
import { TelegramService } from '../../core/telegram';
import { AppCacheService } from '../../shared/cache';
import { discordToTelegramHtml } from '../hoyolab/hoyolab-telegram.format';
import {
  dueReminders,
  parseRegions,
  eventName,
  type IReminder,
  isDailyRaid,
  RAID_TYPE_LABEL,
  REGION_LABEL,
  REMINDER_REGIONS,
  reminderContent,
  reminderDiscordTexts,
  reminderTelegramHtml,
  type TReminderRegion,
} from './ba-reminder.logic';

export { parseRegions };
import {
  BaReminderSent,
  BaReminderSub,
  type BaReminderSubDocument,
} from './ba-reminder.schema';
import { BaService } from './ba.service';
import type { CurrentEvent, CurrentRaid, IConfig } from './types/config';
import type { ILocalization } from './types/localization';

type TPlatform = 'discord' | 'telegram';

@Injectable()
export class BaReminderService implements OnModuleInit {
  private readonly logger = new Logger(BaReminderService.name);
  private running = false;

  constructor(
    @InjectModel(BaReminderSub.name)
    private readonly subs: Model<BaReminderSubDocument>,
    @InjectModel(BaReminderSent.name)
    private readonly sent: Model<BaReminderSent>,
    private readonly baService: BaService,
    private readonly cache: AppCacheService,
    private readonly client: Client,
    private readonly telegram: TelegramService,
  ) {}

  onModuleInit(): void {
    this.registerTelegram();
  }

  // --- Subscriptions ---

  async getRegions(platform: TPlatform, chatId: string): Promise<string[]> {
    const doc = await this.subs.findOne({ platform, chatId }).lean();
    return doc?.regions ?? [];
  }

  /** Turn regions on or off for a chat; returns the regions now enabled. */
  async setRegions(
    platform: TPlatform,
    chatId: string,
    regions: TReminderRegion[],
    on: boolean,
    guildId: string | null = null,
  ): Promise<string[]> {
    const update = on
      ? { $addToSet: { regions: { $each: regions } }, $set: { guildId } }
      : { $pullAll: { regions } };
    const doc = await this.subs
      .findOneAndUpdate({ platform, chatId }, update, {
        upsert: on,
        returnDocument: 'after',
      })
      .lean();
    if (doc && doc.regions.length === 0) {
      await this.subs.deleteOne({ platform, chatId });
    }
    return doc?.regions ?? [];
  }

  statusText(regions: string[]): string {
    const on = REMINDER_REGIONS.filter((r) => regions.includes(r));
    return on.length
      ? `🔔 Đang nhắc Blue Archive cho server: **${on.map((r) => REGION_LABEL[r]).join(', ')}**.`
      : '🔕 Chưa bật nhắc Blue Archive ở đây.';
  }

  // --- Cron ---

  @Cron('0 */5 * * * *')
  async tick(now = Math.floor(Date.now() / 1000)): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const config =
        (await this.cache.get<IConfig>('BA_Common')) ??
        (await this.baService.cacheCommonData());
      for (const name of REMINDER_REGIONS) {
        const region = config.Regions.find((r) => r.Name === name);
        if (!region) continue;
        for (const r of dueReminders(name, region, now)) {
          if (!(await this.claim(r.key))) continue;
          await this.deliver(r);
        }
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`BA reminder tick failed: ${message}`);
    } finally {
      this.running = false;
    }
  }

  /** Record the milestone as sent; false when it already was. */
  private async claim(key: string): Promise<boolean> {
    try {
      await this.sent.create({ _id: key });
      return true;
    } catch (err: any) {
      if (err?.code === 11000) return false;
      throw err;
    }
  }

  async titleOf(r: Pick<IReminder, 'kind' | 'item'>): Promise<string> {
    if (r.kind === 'event') {
      const loc = await this.cache.get<ILocalization>('BA_Localization');
      return eventName((r.item as CurrentEvent).event, loc?.EventName);
    }
    const raid = r.item as CurrentRaid;
    const label = RAID_TYPE_LABEL[raid.type] ?? raid.type;
    const info = await this.baService
      .getCurrentRaidInfo(raid)
      .catch(() => null);
    const terrain =
      typeof info?.Terrain === 'string' && !isDailyRaid(raid)
        ? ` (${info.Terrain})`
        : '';
    return info?.Name ? `${label}: ${info.Name}${terrain}` : label;
  }

  private async deliver(r: IReminder): Promise<void> {
    const content = reminderContent(r, await this.titleOf(r));
    const [head, body, foot] = reminderDiscordTexts(content);
    const container = new ContainerBuilder()
      .setAccentColor(content.accent)
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(head),
        new TextDisplayBuilder().setContent(body),
      )
      .addSeparatorComponents(new SeparatorBuilder())
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(foot));
    const html = reminderTelegramHtml(content);
    const subs = await this.subs.find({ regions: r.region }).lean();
    let ok = 0;
    for (const sub of subs) {
      try {
        if (sub.platform === 'discord') {
          const channel = await this.client.channels.fetch(sub.chatId);
          if (channel?.isSendable()) {
            await channel.send({
              components: [container],
              flags: MessageFlags.IsComponentsV2,
            });
            ok++;
          }
        } else if (this.telegram.enabled) {
          await sendRich(this.telegram.bot!.api, sub.chatId, html);
          ok++;
        }
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        this.logger.warn(
          `BA reminder to ${sub.platform}:${sub.chatId}: ${message}`,
        );
      }
    }
    this.logger.log(`BA reminder ${r.key} sent to ${ok}/${subs.length}`);
  }

  // --- Telegram ---

  private registerTelegram(): void {
    const c = new Composer<Context>();
    c.command('baremind', async (ctx) => {
      const chatId = String(ctx.chat.id);
      const [first, second] = (ctx.match ?? '').trim().split(/\s+/);
      const reply = (s: string) =>
        sendRich(ctx.api, ctx.chat.id, discordToTelegramHtml(s));
      if (!first) {
        return reply(
          this.statusText(await this.getRegions('telegram', chatId)) +
            '\nDùng: /baremind <jp|global|all> <on|off>',
        );
      }
      const regions = parseRegions(first);
      const action = (second ?? 'on').toLowerCase();
      if (!regions.length || !['on', 'off'].includes(action)) {
        return reply('Dùng: /baremind <jp|global|all> <on|off>');
      }
      const now = await this.setRegions(
        'telegram',
        chatId,
        regions,
        action === 'on',
      );
      return reply(this.statusText(now));
    });
    this.telegram.use(c);
  }
}

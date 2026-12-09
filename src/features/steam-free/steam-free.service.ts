import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Cron } from '@nestjs/schedule';
import { Client } from 'discord.js';
import { Model } from 'mongoose';
import { TelegramService } from '../../core/telegram';
import { sendRich } from '../../core/telegram/telegram-rich';
import { NotifyChannelService, NotifyType } from '../../shared/notify-channel';
import {
  discordDealCard,
  ISteamFreeDeal,
  telegramDealHtml,
} from './steam-free.messages';
import { SteamFreeOffer, SteamFreeOfferDocument } from './steam-free.schema';
import { SteamFreeSource } from './steam-free.source';

/** Same app free again later (new end date) is a new offer. */
export const offerKey = (d: Pick<ISteamFreeDeal, 'appId' | 'endsAt'>) =>
  `${d.appId}:${d.endsAt ? d.endsAt.toISOString().slice(0, 10) : '-'}`;

/**
 * Scans Steam for free-to-keep offers every 30 minutes and announces new
 * ones to subscribed Discord channels/DMs and Telegram chats.
 */
@Injectable()
export class SteamFreeService implements OnModuleInit {
  private readonly logger = new Logger(SteamFreeService.name);
  private running = false;
  /** Deals of the last scan, sent to a chat right when it subscribes. */
  private current: ISteamFreeDeal[] = [];

  constructor(
    private readonly source: SteamFreeSource,
    private readonly client: Client,
    private readonly telegram: TelegramService,
    private readonly notify: NotifyChannelService,
    @InjectModel(SteamFreeOffer.name)
    private readonly offers: Model<SteamFreeOfferDocument>,
  ) {}

  onModuleInit(): void {
    setTimeout(() => void this.scan(), 60_000).unref?.();
  }

  @Cron('0 7,37 * * * *')
  async scan(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const deals = await this.source.listFreeToKeep();
      this.current = deals;
      // First run on an empty collection: remember, don't announce.
      const seed = (await this.offers.estimatedDocumentCount()) === 0;
      for (const deal of deals) {
        const key = offerKey(deal);
        const res = await this.offers.updateOne(
          { key },
          {
            $setOnInsert: {
              key,
              appId: deal.appId,
              name: deal.name,
              endsAt: deal.endsAt ?? null,
            },
          },
          { upsert: true },
        );
        if (!res.upsertedCount || seed) continue;
        this.logger.log(`New free-to-keep: ${deal.name} (${deal.appId})`);
        await this.broadcast(deal);
      }
    } catch (err) {
      this.logger.error(`Steam free scan failed: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  /** Active offers, from the last scan (or a fresh one). */
  async active(): Promise<ISteamFreeDeal[]> {
    if (!this.current.length) await this.scan();
    const now = Date.now();
    return this.current.filter((d) => !d.endsAt || d.endsAt.getTime() > now);
  }

  private async broadcast(deal: ISteamFreeDeal): Promise<void> {
    const discord = await this.notify.findByType(NotifyType.STEAM_FREE);
    for (const ch of discord) await this.sendDiscord(ch.channelId, deal);
    const tg = await this.notify.findByType(NotifyType.STEAM_FREE_TELEGRAM);
    for (const ch of tg) await this.sendTelegram(ch.channelId, deal);
  }

  async sendDiscord(channelId: string, deal: ISteamFreeDeal): Promise<void> {
    try {
      const channel = await this.client.channels.fetch(channelId);
      if (channel?.isSendable()) await channel.send(discordDealCard(deal));
    } catch (err) {
      this.logger.warn(`Discord ${channelId}: ${(err as Error).message}`);
    }
  }

  async sendTelegram(chatId: string, deal: ISteamFreeDeal): Promise<void> {
    const api = this.telegram.bot?.api;
    if (!api) return;
    const keyboard = {
      inline_keyboard: [[{ text: 'Nhận trên Steam', url: deal.url }]],
    };
    const html = telegramDealHtml(deal);
    try {
      await sendRich(
        api,
        chatId,
        html,
        { reply_markup: keyboard },
        deal.image
          ? [{ id: 'img', media: { type: 'photo', media: deal.image } }]
          : undefined,
      );
    } catch (err) {
      // Image Telegram could not fetch: retry without it.
      try {
        await sendRich(api, chatId, html.replace(/<figure>.*?<\/figure>/, ''), {
          reply_markup: keyboard,
        });
      } catch {
        this.logger.warn(`Telegram ${chatId}: ${(err as Error).message}`);
      }
    }
  }
}

import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Client } from 'discord.js';
import { AnilistClient } from './anilist.client';
import { alertPayload } from './airing.embeds';
import { AiringAlert, AiringState, planAiring } from './airing.logic';
import { AiringService } from './airing.service';

@Injectable()
export class AiringCron {
  private readonly logger = new Logger(AiringCron.name);
  private isRunning = false;

  constructor(
    private readonly airing: AiringService,
    private readonly anilist: AnilistClient,
    private readonly client: Client,
  ) {}

  @Cron(CronExpression.EVERY_10_MINUTES)
  async checkAiring() {
    if (this.isRunning) return;
    this.isRunning = true;
    try {
      await this.runCheck(Math.floor(Date.now() / 1000));
    } catch (err) {
      this.logger.error('Airing check failed', err as Error);
    } finally {
      this.isRunning = false;
    }
  }

  async runCheck(nowSec: number) {
    const shows = await this.airing.findAll();
    if (!shows.length) return;
    const media = await this.anilist.mediaByIds(shows.map((s) => s.anilistId));
    const byId = new Map(media.map((m) => [m.id, m]));

    for (const show of shows) {
      const { state, alerts } = planAiring(
        show,
        byId.get(show.anilistId) ?? null,
        nowSec,
      );
      // Save first: a crash mid-send must not resend after restart.
      await this.airing.saveState(show, state);
      for (const alert of alerts) await this.deliver(state, alert);
    }
  }

  private async deliver(show: AiringState, alert: AiringAlert) {
    const payload = alertPayload(show, alert) as any;
    const { kind, id } = alert.follower;
    try {
      if (kind === 'user') {
        await this.client.users.send(id, payload);
      } else {
        const channel = await this.client.channels.fetch(id);
        if (channel && 'send' in channel) await (channel as any).send(payload);
      }
    } catch (err) {
      this.logger.warn(
        `Could not send ${alert.kind} alert for ${show.anilistId} to ${kind} ${id}: ${(err as Error).message}`,
      );
    }
  }
}

import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ConfigService } from '@nestjs/config';
import { Client, EmbedBuilder, Events, TextChannel } from 'discord.js';
import { NotifyChannelService, NotifyType } from '../../shared/notify-channel';
import { AppCacheService } from '../../shared/cache';
import { BaService } from './ba.service';
import { updateFields } from './ba-update.logic';
import type { ILocalization } from './types/localization';
import * as C from './ba.constants';
import { toV2 } from '../../shared/components-v2';

/** notifyType the v2 BA commands stored before they moved to NotifyType. */
const OBSOLETE_BA_NOTIFY_TYPE = 'BA_SCHALEDB_UPDATE';

@Injectable()
export class BaCronService implements OnModuleInit {
  private readonly logger = new Logger(BaCronService.name);

  constructor(
    private readonly baService: BaService,
    private readonly client: Client,
    private readonly notifyChannelService: NotifyChannelService,
    private readonly configService: ConfigService,
    private readonly cacheService: AppCacheService,
  ) {}

  async onModuleInit(): Promise<void> {
    // Wait for the Discord gateway: a full sync parses and writes large
    // payloads, and running it during login starves the event loop so the
    // handshake (and app.listen) never completes on small instances.
    this.client.once(Events.ClientReady, () => void this.startup());

    try {
      const moved = await this.notifyChannelService.renameType(
        OBSOLETE_BA_NOTIFY_TYPE,
        NotifyType.BA_SCHALEDB_UPDATE,
      );
      if (moved) {
        this.logger.log(`Migrated ${moved} SchaleDB notify subscription(s)`);
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`SchaleDB notify migration failed: ${message}`);
    }
  }

  /**
   * Restarts are frequent on free instances (deploys, idle spin-down). The
   * check below only fetches the small config + localization files, and runs
   * the full sync only when SchaleDB's `build` differs from the one stored in
   * Mongo by the last successful sync.
   */
  private async startup(): Promise<void> {
    if (this.configService.get<boolean>('BA_SYNC_ON_STARTUP', true)) {
      return this.checkSchaleDBUpdate();
    }
    this.logger.log('SchaleDB startup sync skipped (BA_SYNC_ON_STARTUP=false)');
    try {
      await this.baService.cacheCommonData();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`SchaleDB cache failed: ${message}`);
    }
  }

  /**
   * schaledb.com bumps `build` (a unix timestamp) in config.min.json on each
   * data release. The old GitHub repo stopped updating in 2024-08.
   */
  @Cron('0 0 * * * *') // Every hour
  async checkSchaleDBUpdate() {
    try {
      const config = await this.baService.cacheCommonData();
      const result = await this.baService.syncIfOutdated(config);
      if (!result) return;
      const { build, newStudents, newEventIds } = result;
      this.logger.log(
        `SchaleDB synced to build ${build}: ${newStudents.length} new student(s), ${newEventIds.length} new event(s)`,
      );

      const localization =
        await this.cacheService.get<ILocalization>('BA_Localization');
      const fields = updateFields(
        newStudents,
        newEventIds,
        localization?.EventName,
      );
      // Most builds only touch items, enemies, etc.: not worth a message.
      if (fields.length === 0) return;

      // Build notification embed
      const embed = new EmbedBuilder()
        .setTitle(`SchaleDB updated`)
        .setURL(`${C.SCHALE_BASE}/home`)
        .setColor(0x00ff00)
        .setDescription(`Data build \`${build}\` (<t:${build}:f>)`)
        .addFields(fields)
        .setTimestamp()
        .setFooter({
          text: 'SchaleDB',
          iconURL: this.client.user?.avatarURL() ?? undefined,
        });

      const channels = await this.notifyChannelService.findByType(
        NotifyType.BA_SCHALEDB_UPDATE,
      );
      for (const ch of channels) {
        try {
          const channel = this.client.channels.cache.get(ch.channelId) as
            TextChannel | undefined;
          if (channel) await channel.send(toV2({ embeds: [embed] }));
        } catch {
          /* skip unreachable channels */
        }
      }
    } catch (err: any) {
      this.logger.error(`SchaleDB check failed: ${err.message}`);
    }
  }
}

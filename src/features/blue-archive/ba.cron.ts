import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Client, EmbedBuilder, TextChannel } from 'discord.js';
import { AppHttpService } from '../../shared/http';
import { AppCacheService } from '../../shared/cache';
import { NotifyChannelService, NotifyType } from '../../shared/notify-channel';
import { BaService } from './ba.service';
import * as C from './ba.constants';
import type { IConfig } from './types/config';

/** notifyType the v2 BA commands stored before they moved to NotifyType. */
const OBSOLETE_BA_NOTIFY_TYPE = 'BA_SCHALEDB_UPDATE';

@Injectable()
export class BaCronService implements OnModuleInit {
  private readonly logger = new Logger(BaCronService.name);

  constructor(
    private readonly httpService: AppHttpService,
    private readonly cacheService: AppCacheService,
    private readonly baService: BaService,
    private readonly client: Client,
    private readonly notifyChannelService: NotifyChannelService,
  ) {}

  async onModuleInit(): Promise<void> {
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

  private isRunning = false;

  /**
   * schaledb.com bumps `build` (a unix timestamp) in config.min.json on each
   * data release. The old GitHub repo stopped updating in 2024-08.
   */
  @Cron('0 0 * * * *') // Every hour
  async checkSchaleDBUpdate() {
    if (this.isRunning) return;
    this.isRunning = true;
    try {
      const { data: config } = await this.httpService.get<IConfig>(
        C.CONFIG_DATA_URL,
      );
      const build = config.build;
      // Set by BaService.cacheCommonData (startup sync or a previous run).
      const previousBuild = (await this.cacheService.get<IConfig>('BA_Common'))
        ?.build;
      if (previousBuild === build) return;

      await this.baService.cacheCommonData();
      const currentCounts = await this.getDataCounts();
      await this.baService.syncAll();
      const newCounts = await this.getDataCounts();

      // Nothing to compare against yet (startup sync disabled): no notification.
      if (previousBuild === undefined) {
        this.logger.log(`SchaleDB initial sync complete [build ${build}]`);
        return;
      }

      // Build notification embed
      const embed = new EmbedBuilder()
        .setTitle(`SchaleDB updated`)
        .setURL(`${C.SCHALE_BASE}/home`)
        .setColor(0x00ff00)
        .setDescription(`Data build \`${build}\` (<t:${build}:f>)`)
        .addFields({
          name: 'Changes',
          value: `\`\`\`${Object.entries(newCounts)
            .map(([key, val]) => {
              const old = currentCounts[key] ?? 0;
              const diff = val - old;
              return `・ ${key}: ${val}${diff !== 0 ? ` (${diff > 0 ? '+' : ''}${diff})` : ''}`;
            })
            .join('\n')}\`\`\``,
        })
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
          if (channel) await channel.send({ embeds: [embed] });
        } catch {
          /* skip unreachable channels */
        }
      }

      this.logger.log(`SchaleDB updated to build ${build}`);
    } catch (err: any) {
      this.logger.error(`SchaleDB check failed: ${err.message}`);
    } finally {
      this.isRunning = false;
    }
  }

  private async getDataCounts(): Promise<Record<string, number>> {
    return {
      Students: (await this.cacheService.get<number>('BA_StudentsCount')) ?? 0,
      Currencies:
        (await this.cacheService.get<number>('BA_CurrenciesCount')) ?? 0,
      Enemies: (await this.cacheService.get<number>('BA_EnemiesCount')) ?? 0,
      Equipments:
        (await this.cacheService.get<number>('BA_EquipmentsCount')) ?? 0,
      Furnitures:
        (await this.cacheService.get<number>('BA_FurnituresCount')) ?? 0,
      Items: (await this.cacheService.get<number>('BA_ItemsCount')) ?? 0,
      Raids: (await this.cacheService.get<number>('BA_RaidsCount')) ?? 0,
      RaidSeasons:
        (await this.cacheService.get<number>('BA_RaidSeasonsCount')) ?? 0,
      TimeAttacks:
        (await this.cacheService.get<number>('BA_TimeAttacksCount')) ?? 0,
      WorldRaids:
        (await this.cacheService.get<number>('BA_WorldRaidsCount')) ?? 0,
      Summons: (await this.cacheService.get<number>('BA_SummonsCount')) ?? 0,
    };
  }
}

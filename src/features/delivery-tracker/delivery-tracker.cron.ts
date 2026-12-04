import { Injectable, Logger } from '@nestjs/common';
import { Cron, SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import { AttachmentBuilder, Client } from 'discord.js';
import { AppHttpService } from '../../shared/http';
import { DeliveryTrackerConstants } from './delivery-tracker.constants';
import { DeliveryTrackerEmbeds } from './delivery-tracker.embeds';
import { DeliveryTrackerHelper } from './delivery-tracker.helper';
import { DeliveryTrackerService } from './delivery-tracker.service';
import { DeliveryStatus, ITrackingRecord } from './delivery-tracker.types';
import { ITrackerProvider } from './providers/tracker-provider.interface';
import { DeliveryTrackerDocument } from './schemas/delivery-tracker.schema';
import { toV2 } from '../../shared/components-v2';

@Injectable()
export class DeliveryTrackerCron {
  private readonly logger = new Logger(DeliveryTrackerCron.name);

  constructor(
    private readonly trackerService: DeliveryTrackerService,
    private readonly trackerEmbeds: DeliveryTrackerEmbeds,
    private readonly trackerHelper: DeliveryTrackerHelper,
    private readonly client: Client,
    private readonly schedulerRegistry: SchedulerRegistry,
    private readonly httpService: AppHttpService,
  ) {}

  /** Register one cron job per provider */
  onModuleInit() {
    for (const provider of this.trackerHelper.getAllProviders()) {
      if (!provider.pollingCron) {
        this.logger.log(
          `Skipping polling cron for ${provider.providerName} (pollingCron is null)`,
        );
        continue;
      }

      const jobName = `delivery-tracker-poll-${provider.providerName}`;

      const job = new CronJob(
        provider.pollingCron,
        () => this.pollProvider(provider),
        null,
        true,
        DeliveryTrackerConstants.TIMEZONE,
      );

      this.schedulerRegistry.addCronJob(jobName, job);
      this.logger.log(
        `Registered polling cron for ${provider.providerName}: ${provider.pollingCron}`,
      );
    }
  }

  // ─── Code-Centric Polling ─────────────────────────────────────

  private readonly polling = new Set<string>();

  private async pollProvider(provider: ITrackerProvider): Promise<void> {
    if (this.polling.has(provider.providerName)) {
      this.logger.warn(
        `Previous ${provider.providerName} poll still running, skipping.`,
      );
      return;
    }
    this.polling.add(provider.providerName);
    this.logger.log(`Polling ${provider.providerName} trackers...`);

    try {
      // 1. Get distinct active tracking codes for this provider
      const codes = await this.trackerService.getDistinctActiveCodes(
        provider.providerName,
      );

      if (!codes.length) {
        this.logger.debug(`No active ${provider.providerName} codes to poll.`);
        return;
      }

      let codesToPoll = codes;

      if (typeof provider.filterActiveCodes === 'function') {
        const activeTrackers = await this.trackerService.getActiveTrackers(
          provider.providerName,
        );
        const statusMap = new Map<string, string>();
        for (const doc of activeTrackers) {
          if (doc.records.length) {
            statusMap.set(
              doc.trackingCode,
              doc.records[0].code || doc.records[0].status,
            );
          }
        }

        try {
          const result = await provider.filterActiveCodes(codes, (c) =>
            statusMap.get(c),
          );

          // Phase 1: Process detected swaps (displayCode swaps only!)
          if (result.swaps && Object.keys(result.swaps).length > 0) {
            for (const [oldCode, newCode] of Object.entries(result.swaps)) {
              const docsToSwap =
                await this.trackerService.getActiveTrackersByCode(oldCode);
              for (const doc of docsToSwap) {
                await this.handleDisplaySwap(doc, newCode);
              }
            }
          }

          codesToPoll = result.codesToPoll;
        } catch (error) {
          this.logger.error(
            `Error in filterActiveCodes for ${provider.providerName}:`,
            error,
          );
        }
      }

      this.logger.log(
        `Polling ${codesToPoll.length} unique ${provider.providerName} code(s)...`,
      );

      for (const code of codesToPoll) {
        await this.pollSingleCode(code, provider);
        await new Promise((r) => setTimeout(r, provider.pollingDelayMs));
      }

      this.logger.log(`${provider.providerName} polling complete.`);
    } catch (error) {
      this.logger.error(
        `Error during ${provider.providerName} polling:`,
        error,
      );
    } finally {
      this.polling.delete(provider.providerName);
    }
  }

  /** Fetch once for a code, then fan out to all tracker docs for that code */
  private async pollSingleCode(
    code: string,
    provider: ITrackerProvider,
  ): Promise<void> {
    try {
      // 2. Get all active tracker docs for this code first to access providerMeta
      const docs = await this.trackerService.getActiveTrackersByCode(code);
      if (!docs.length) return;

      const providerMeta = docs[0].providerMeta;

      // 3. Fetch from provider API once
      const fetchedRecords = await this.trackerHelper.fetchRecords(
        code,
        provider.providerName,
        providerMeta,
      );

      if (!fetchedRecords.length) {
        // Still touch all docs so lastPolledAt updates
        for (const doc of docs) {
          await this.trackerService.touchPolled(code, doc.ownerId);
        }
        return;
      }

      const newStatus = provider.resolveStatus(fetchedRecords);

      for (const doc of docs) {
        await this.updateSingleDoc(doc, fetchedRecords, newStatus);
      }

      // 4. Terminal fan-out — mark ALL docs ended
      if (DeliveryTrackerConstants.TERMINAL_STATUSES.includes(newStatus)) {
        const isFailed =
          newStatus === DeliveryStatus.FAILED ||
          newStatus === DeliveryStatus.CANCELLED;
        await this.trackerService.markAllEndedByCode(code, isFailed);
        this.logger.log(`All trackers for ${code} marked ended: ${newStatus}`);
      }
    } catch (error) {
      this.logger.error(`Error polling code ${code}:`, error);
    }
  }

  public async handleDisplaySwap(
    doc: DeliveryTrackerDocument,
    newDisplayCode: string,
  ): Promise<void> {
    if (doc.providerMeta?.displayCode === newDisplayCode) return;

    this.logger.log(
      `Soft swapping display code for ${doc.trackingCode} → ${newDisplayCode}`,
    );

    let newUrl = doc.trackingUrl;
    const newProviderName = this.trackerHelper.detectProvider(newDisplayCode);
    if (newProviderName) {
      const newProviderImpl = this.trackerHelper.getProvider(newProviderName);
      if (newProviderImpl) {
        newUrl = newProviderImpl.getTrackingUrl(newDisplayCode);
      }
    }

    const providerMeta = { ...doc.providerMeta, displayCode: newDisplayCode };

    doc.providerMeta = providerMeta;
    doc.trackingUrl = newUrl;

    await this.trackerService.updateDisplaySwap(
      doc.trackingCode,
      doc.ownerId,
      providerMeta,
      newUrl,
    );

    for (const target of doc.broadcastTargets) {
      if (target.status !== 'approved') continue;
      try {
        const msg = `🔄 **Notice:** Tracking code \`${doc.trackingCode}\` (${doc.remark}) is now tracked as \`${newDisplayCode}\`!`;
        if (target.type === 'channel' && target.channelId) {
          const channel = await this.client.channels.fetch(target.channelId);
          if (channel && 'send' in channel)
            await (channel as any).send({ content: msg });
        } else if (target.type === 'dm') {
          const user = await this.client.users.fetch(target.userId);
          await user.send(msg);
        }
      } catch (e) {
        this.logger.debug(
          `Could not broadcast code swap to ${target.userId}: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }
  }

  public async processWebhookSync(
    code: string,
    displayCode: string | undefined,
    fetchedRecords: ITrackingRecord[],
    provider: ITrackerProvider,
  ): Promise<void> {
    const docs = await this.trackerService.getActiveTrackersByCode(code);
    if (!docs.length) return;

    for (const doc of docs) {
      if (displayCode && doc.providerMeta?.displayCode !== displayCode) {
        await this.handleDisplaySwap(doc, displayCode);
        doc.providerMeta = { ...doc.providerMeta, displayCode }; // Patch memory for updateSingleDoc
      }
    }

    if (!fetchedRecords.length) {
      for (const doc of docs) {
        await this.trackerService.touchPolled(code, doc.ownerId);
      }
      return;
    }

    const newStatus = provider.resolveStatus(fetchedRecords);

    for (const doc of docs) {
      await this.updateSingleDoc(doc, fetchedRecords, newStatus);
    }

    // Terminal fan-out — mark ALL docs ended
    if (DeliveryTrackerConstants.TERMINAL_STATUSES.includes(newStatus)) {
      const isFailed =
        newStatus === DeliveryStatus.FAILED ||
        newStatus === DeliveryStatus.CANCELLED;
      await this.trackerService.markAllEndedByCode(code, isFailed);
      this.logger.log(`All trackers for ${code} marked ended: ${newStatus}`);
    }
  }

  /** Diff & update a single tracker doc, broadcast new records */
  private async updateSingleDoc(
    doc: DeliveryTrackerDocument,
    fetchedRecords: any[],
    newStatus: any,
  ): Promise<void> {
    const newRecords = this.trackerHelper.diffRecords(
      doc.records,
      fetchedRecords,
    );

    if (!newRecords.length) {
      await this.trackerService.touchPolled(doc.trackingCode, doc.ownerId);
      return;
    }

    await this.trackerService.appendRecords(
      doc.trackingCode,
      doc.ownerId,
      newRecords,
      newStatus,
    );

    // Broadcast each new record to approved targets (oldest first for chronological order)
    const chronologicalRecords = [...newRecords].reverse();
    for (const record of chronologicalRecords) {
      const recordStatus = this.trackerHelper.resolveStatus(doc.provider, [
        record,
      ]);
      const embed = this.trackerEmbeds.trackingUpdateEmbed(
        doc,
        record,
        recordStatus,
      );

      const attachments: AttachmentBuilder[] = [];
      if (record.photoUrls?.length) {
        for (let i = 0; i < record.photoUrls.length; i++) {
          const url = record.photoUrls[i];
          if (!url?.startsWith('http')) continue;
          try {
            const res = await this.httpService.get(url, {
              responseType: 'arraybuffer',
            });
            const buffer = Buffer.from(res.data);
            let extension = url.split('.').pop()?.split('?')[0];
            if (!extension || extension.length > 5) extension = 'jpg';
            const filename = `delivered_${i + 1}.${extension}`;
            const attachment = new AttachmentBuilder(buffer, {
              name: filename,
            });
            if (i === 0) embed.setImage(`attachment://${filename}`);
            attachments.push(attachment);
          } catch (e) {
            this.logger.warn(
              `Failed to download photo[${i}] for ${doc.trackingCode}: ${e}`,
            );
          }
        }
      }

      for (const target of doc.broadcastTargets) {
        if (target.status !== 'approved') continue;

        try {
          if (target.type === 'channel' && target.channelId) {
            const channel = await this.client.channels.fetch(target.channelId);
            if (channel && 'send' in channel) {
              await (channel as any).send(
                toV2({
                  embeds: [embed],
                  files: attachments,
                }),
              );
              // 500ms delay to respect Discord 50 req/sec rate limit & ensure order
              await new Promise((r) => setTimeout(r, 500));
            }
          } else if (target.type === 'dm') {
            const user = await this.client.users.fetch(target.userId);
            await user.send(toV2({ embeds: [embed], files: attachments }));
            await new Promise((r) => setTimeout(r, 500));
          }
        } catch (err) {
          this.logger.warn(
            `Failed to broadcast to ${target.type}:${target.userId}: ${err}`,
          );
        }
      }
    }
  }

  // ─── Stale Tracker Checks ────────────────────────────────────

  /**
   * Once a day, independent of provider polling: the warning fires when
   * daysSinceUpdate is a multiple of STALE_WARNING_DAYS, which holds for a
   * whole day, so running it per poll would DM the owner on every poll.
   */
  @Cron('0 0 9 * * *', { timeZone: DeliveryTrackerConstants.TIMEZONE })
  async checkStaleTrackers(): Promise<void> {
    try {
      await this.runStaleTrackerCheck();
    } catch (error) {
      this.logger.error('Error during stale tracker check:', error);
    }
  }

  private async runStaleTrackerCheck(): Promise<void> {
    const staleTrackers = await this.trackerService.getStaleTrackers(
      DeliveryTrackerConstants.STALE_WARNING_DAYS,
    );

    for (const tracker of staleTrackers) {
      const daysSinceUpdate = Math.floor(
        (Date.now() - new Date(tracker.lastUpdatedAt).getTime()) /
          (1000 * 60 * 60 * 24),
      );

      if (daysSinceUpdate >= DeliveryTrackerConstants.AUTO_FAIL_DAYS) {
        await this.trackerService.markFailed(
          tracker.trackingCode,
          tracker.ownerId,
        );
        this.logger.log(
          `Tracker ${tracker.trackingCode} (owner: ${tracker.ownerId}) auto-failed after ${daysSinceUpdate} days.`,
        );

        try {
          const owner = await this.client.users.fetch(tracker.ownerId);
          await owner.send(
            `❌ Tracker \`${tracker.trackingCode}\` (${tracker.remark}) has been automatically closed after ${daysSinceUpdate} days without updates.`,
          );
        } catch {
          // Owner DMs closed
        }
        continue;
      }

      if (daysSinceUpdate % DeliveryTrackerConstants.STALE_WARNING_DAYS === 0) {
        try {
          const owner = await this.client.users.fetch(tracker.ownerId);
          await owner.send(
            toV2({
              embeds: [this.trackerEmbeds.staleWarningEmbed(tracker)],
            }),
          );
        } catch {
          // Owner DMs closed
        }
      }
    }
  }
}

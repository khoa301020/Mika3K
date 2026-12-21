import { Injectable, Logger } from '@nestjs/common';
import { Cron, SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import { AppHttpService } from '../../shared/http';
import { DeliveryTrackerConstants } from './delivery-tracker.constants';
import { DeliveryTrackerHelper } from './delivery-tracker.helper';
import { DeliveryTrackerService } from './delivery-tracker.service';
import { DeliveryStatus, ITrackingRecord } from './delivery-tracker.types';
import { ITrackerProvider } from './providers/tracker-provider.interface';
import { DeliveryTrackerDocument } from './schemas/delivery-tracker.schema';
import { TrackingPhoto } from './notifiers/tracking-notifier';
import { TrackingNotifierService } from './notifiers/tracking-notifier.service';
import { isAwaitingPickup } from './telegram/telegram-qr-pin.service';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whole days since the code was added, when a pickup reminder is due: the
 * carrier has not picked it up, reminders are on, and a new whole day has
 * passed since the last one. Otherwise null.
 */
export function pickupReminderDays(
  doc: Pick<
    DeliveryTrackerDocument,
    'pickupRemindedDays' | 'pickupReminderMuted'
  > & { createdAt?: Date | string },
  status: DeliveryStatus | undefined,
  now = Date.now(),
): number | null {
  if (!isAwaitingPickup(status) || doc.pickupReminderMuted || !doc.createdAt) {
    return null;
  }
  const days = Math.floor((now - new Date(doc.createdAt).getTime()) / DAY_MS);
  return days >= 1 && days > (doc.pickupRemindedDays ?? 0) ? days : null;
}

/** Same event again: nothing the reader has not already been told. */
export function isRepeatRecord(
  prev: ITrackingRecord,
  next: ITrackingRecord,
): boolean {
  return (
    prev.status === next.status &&
    prev.description === next.description &&
    (prev.location ?? null) === (next.location ?? null) &&
    (prev.reason ?? '') === (next.reason ?? '') &&
    !next.photoUrls?.length
  );
}

@Injectable()
export class DeliveryTrackerCron {
  private readonly logger = new Logger(DeliveryTrackerCron.name);

  constructor(
    private readonly trackerService: DeliveryTrackerService,
    private readonly trackerHelper: DeliveryTrackerHelper,
    private readonly notifier: TrackingNotifierService,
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

      // The detail answer may name a new code (pre-import → LEX/J&T).
      const shown = provider.takeDisplayCode?.(code);
      if (shown) {
        for (const doc of docs) await this.handleDisplaySwap(doc, shown);
      }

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

  /**
   * On-demand check of one tracker's code (the Telegram 🔄 button). Goes
   * through the same path as the cron, so every target gets the new events
   * and the next poll does not see them as already known.
   */
  public async refreshCode(trackingCode: string): Promise<void> {
    const docs =
      await this.trackerService.getActiveTrackersByCode(trackingCode);
    if (!docs.length) return;
    const provider = this.trackerHelper.getProvider(docs[0].provider);
    if (provider) await this.pollSingleCode(docs[0].trackingCode, provider);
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

    await this.notifier.broadcast(doc.broadcastTargets, {
      kind: 'displaySwap',
      doc,
      newDisplayCode,
    });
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
      await this.remindPickup(doc, newStatus);
      return;
    }

    await this.trackerService.appendRecords(
      doc.trackingCode,
      doc.ownerId,
      newRecords,
      newStatus,
    );

    // Broadcast each new record to approved targets (oldest first for chronological order)
    // Records are newest first; the one before the oldest new record is the
    // latest already known. A record that only repeats it (same status, text,
    // place and reason, e.g. Cainiao's hourly "in transit") is saved silently.
    const chronologicalRecords = [...newRecords].reverse();
    let previous: ITrackingRecord | undefined = doc.records[0];
    for (const record of chronologicalRecords) {
      const repeat = previous && isRepeatRecord(previous, record);
      previous = record;
      if (repeat) continue;
      const recordStatus = this.trackerHelper.resolveStatus(doc.provider, [
        record,
      ]);
      const photos = await this.downloadPhotos(doc, record);

      // 500ms between sends respects Discord's rate limit and keeps order
      await this.notifier.broadcast(
        doc.broadcastTargets,
        { kind: 'update', doc, record, status: recordStatus, photos },
        500,
      );
    }
    await this.remindPickup(doc, newStatus);
  }

  /** One message per whole day the carrier still has not picked the code up. */
  private async remindPickup(
    doc: DeliveryTrackerDocument,
    status: DeliveryStatus,
  ): Promise<void> {
    const days = pickupReminderDays(doc as any, status);
    if (days === null) return;
    await this.trackerService.setPickupRemindedDays(String(doc._id), days);
    await this.notifier.broadcast(
      doc.broadcastTargets,
      { kind: 'awaitingPickup', doc, days },
      500,
    );
  }

  /** Download delivery proof photos once, so every platform can upload them. */
  private async downloadPhotos(
    doc: DeliveryTrackerDocument,
    record: ITrackingRecord,
  ): Promise<TrackingPhoto[]> {
    const photos: TrackingPhoto[] = [];
    const urls = (record.photoUrls ?? []).slice(
      0,
      DeliveryTrackerConstants.PHOTO_MAX_COUNT,
    );
    for (let i = 0; i < urls.length; i++) {
      const url = urls[i];
      if (!url?.startsWith('http')) continue;
      try {
        const res = await this.httpService.get(
          url,
          DeliveryTrackerConstants.PHOTO_REQUEST,
        );
        let extension = url.split('.').pop()?.split('?')[0];
        if (!extension || extension.length > 5) extension = 'jpg';
        photos.push({
          buffer: Buffer.from(res.data),
          filename: `delivered_${i + 1}.${extension}`,
        });
      } catch (e) {
        this.logger.warn(
          `Failed to download photo[${i}] for ${doc.trackingCode}: ${e}`,
        );
      }
    }
    return photos;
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

        await this.notifier.notifyOwner(tracker.ownerId, {
          kind: 'autoFailed',
          doc: tracker,
          days: daysSinceUpdate,
        });
        continue;
      }

      if (daysSinceUpdate % DeliveryTrackerConstants.STALE_WARNING_DAYS === 0) {
        await this.notifier.notifyOwner(tracker.ownerId, {
          kind: 'stale',
          doc: tracker,
        });
      }
    }
  }
}

import { Injectable } from '@nestjs/common';
import { DeliveryTrackerHelper } from '../delivery-tracker.helper';
import { DeliveryTrackerService } from '../delivery-tracker.service';
import {
  DeliveryProvider,
  DeliveryTrackerError,
  IBroadcastTarget,
  ITrackingRecord,
} from '../delivery-tracker.types';
import { TELEGRAM_OWNER_PREFIX } from '../notifiers/tracking-notifier';
import { DeliveryTrackerDocument } from '../schemas/delivery-tracker.schema';
import { AccountLinkService } from './account-link.service';

/** Where notifications go: the chat the command ran in, the other platform, or both. */
export type NotifyMode = 'here' | 'other' | 'both';

export type TrackResult =
  | {
      kind: 'created';
      tracker: DeliveryTrackerDocument;
      initialRecords: ITrackingRecord[];
    }
  | { kind: 'attached'; tracker: DeliveryTrackerDocument; added: number };

/** Tracker creation that knows about linked Discord ⇄ Telegram accounts. */
@Injectable()
export class CrossPlatformTrackService {
  constructor(
    private readonly links: AccountLinkService,
    private readonly trackerService: DeliveryTrackerService,
    private readonly trackerHelper: DeliveryTrackerHelper,
  ) {}

  /**
   * Targets for a new tracker. `here` is the chat the command ran in.
   * The other platform needs a linked account, so nobody can push
   * notifications into a stranger's chat.
   */
  async buildTargets(
    ownerId: string,
    here: IBroadcastTarget,
    mode: NotifyMode,
  ): Promise<IBroadcastTarget[]> {
    if (mode === 'here') return [here];
    const other = await this.otherPlatformTarget(ownerId);
    if (!other) {
      throw new DeliveryTrackerError(
        'NOT_LINKED',
        'Your Discord and Telegram accounts are not linked yet: send /link to the Telegram bot first.',
      );
    }
    return mode === 'both' ? [here, other] : [other];
  }

  /** Private chat of the owner on the other platform, if accounts are linked. */
  async otherPlatformTarget(ownerId: string): Promise<IBroadcastTarget | null> {
    if (ownerId.startsWith(TELEGRAM_OWNER_PREFIX)) {
      const discordId = await this.links.getDiscordIdFor(
        ownerId.slice(TELEGRAM_OWNER_PREFIX.length),
      );
      return discordId
        ? { userId: discordId, type: 'dm', status: 'approved' }
        : null;
    }
    const telegramId = await this.links.getTelegramIdFor(ownerId);
    return telegramId
      ? {
          userId: `${TELEGRAM_OWNER_PREFIX}${telegramId}`,
          chatId: telegramId,
          type: 'telegram',
          status: 'approved',
        }
      : null;
  }

  /**
   * Create the tracker, or, when the same person (linked account) already
   * tracks this code, add the new targets to that tracker instead: two
   * trackers would send every update twice.
   */
  async track(
    code: string,
    provider: DeliveryProvider,
    remark: string,
    ownerId: string,
    targets: IBroadcastTarget[],
  ): Promise<TrackResult> {
    const identities = await this.links.identities(ownerId);
    if (identities.length > 1) {
      const cleanCode = this.cleanCode(code, provider, remark);
      const existing = await this.trackerService.getActiveTrackerForOwners(
        cleanCode,
        identities.filter((id) => id !== ownerId),
      );
      if (existing) {
        let added = 0;
        for (const target of targets) {
          const { error } = await this.trackerService.addBroadcastTarget(
            existing.trackingCode,
            existing.ownerId,
            target,
          );
          if (!error) added++;
        }
        const tracker =
          (await this.trackerService.getTrackerByCodeAndOwner(
            existing.trackingCode,
            existing.ownerId,
          )) ?? existing;
        return { kind: 'attached', tracker, added };
      }
    }

    const { tracker, initialRecords } =
      await this.trackerHelper.createTrackerWithInitialFetch(
        code,
        provider,
        remark,
        ownerId,
        targets,
      );
    return { kind: 'created', tracker, initialRecords };
  }

  /** The code as createTrackerWithInitialFetch will store it. */
  private cleanCode(
    code: string,
    provider: DeliveryProvider,
    remark: string,
  ): string {
    const impl = this.trackerHelper.getProvider(provider);
    if (impl && typeof impl.parseInput === 'function') {
      return impl.parseInput(code, remark).cleanCode;
    }
    return code.toUpperCase();
  }
}

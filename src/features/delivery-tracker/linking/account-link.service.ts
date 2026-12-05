import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'crypto';
import { Model } from 'mongoose';
import { TELEGRAM_OWNER_PREFIX } from '../notifiers/tracking-notifier';
import { AccountLink, AccountLinkDocument } from './account-link.schema';

const LINK_CODE_TTL_MS = 10 * 60 * 1000;
const INVITE_TTL_MS = 24 * 60 * 60 * 1000;

export interface WatchInvite {
  trackerId: string;
  inviterOwnerId: string;
}

/**
 * Links a Discord account to a Telegram account, so a tracker registered on
 * one platform can notify the other, and both platforms see the same trackers.
 * One-time codes and invite tokens live in memory: a restart only expires them.
 */
@Injectable()
export class AccountLinkService {
  private readonly linkCodes = new Map<
    string,
    { telegramId: string; expires: number }
  >();
  private readonly invites = new Map<
    string,
    WatchInvite & { expires: number }
  >();

  constructor(
    @InjectModel(AccountLink.name)
    private readonly linkModel: Model<AccountLinkDocument>,
  ) {}

  // ─── Linking ──────────────────────────────────────────────────

  /** Telegram side: a 6-character code the user types on Discord. */
  createLinkCode(telegramId: string): string {
    this.prune(this.linkCodes);
    const code = randomBytes(4)
      .toString('base64url')
      .replace(/[-_]/g, 'X')
      .slice(0, 6)
      .toUpperCase();
    this.linkCodes.set(code, {
      telegramId,
      expires: Date.now() + LINK_CODE_TTL_MS,
    });
    return code;
  }

  /** Discord side: consume the code. Returns the linked Telegram id, or null. */
  async redeemLinkCode(
    code: string,
    discordId: string,
  ): Promise<string | null> {
    const key = code.trim().toUpperCase();
    const entry = this.linkCodes.get(key);
    if (!entry || entry.expires < Date.now()) return null;
    this.linkCodes.delete(key);

    // One link per account on each side: replace older links.
    await this.linkModel.deleteMany({
      $or: [{ discordId }, { telegramId: entry.telegramId }],
    });
    await this.linkModel.create({ discordId, telegramId: entry.telegramId });
    return entry.telegramId;
  }

  async unlinkDiscord(discordId: string): Promise<boolean> {
    const res = await this.linkModel.deleteOne({ discordId });
    return res.deletedCount > 0;
  }

  async unlinkTelegram(telegramId: string): Promise<boolean> {
    const res = await this.linkModel.deleteOne({ telegramId });
    return res.deletedCount > 0;
  }

  async getTelegramIdFor(discordId: string): Promise<string | null> {
    const link = await this.linkModel.findOne({ discordId }).lean();
    return link?.telegramId ?? null;
  }

  async getDiscordIdFor(telegramId: string): Promise<string | null> {
    const link = await this.linkModel.findOne({ telegramId }).lean();
    return link?.discordId ?? null;
  }

  /**
   * Every owner id that belongs to this person: their own, plus the linked
   * account's (Discord id or `tg:<id>`).
   */
  async identities(ownerId: string): Promise<string[]> {
    if (ownerId.startsWith(TELEGRAM_OWNER_PREFIX)) {
      const discordId = await this.getDiscordIdFor(
        ownerId.slice(TELEGRAM_OWNER_PREFIX.length),
      );
      return discordId ? [ownerId, discordId] : [ownerId];
    }
    const telegramId = await this.getTelegramIdFor(ownerId);
    return telegramId
      ? [ownerId, `${TELEGRAM_OWNER_PREFIX}${telegramId}`]
      : [ownerId];
  }

  // ─── Watch invites (Telegram deep links) ─────────────────────

  createInvite(invite: WatchInvite): string {
    this.prune(this.invites);
    const token = randomBytes(9).toString('base64url');
    this.invites.set(token, { ...invite, expires: Date.now() + INVITE_TTL_MS });
    return token;
  }

  /** Invites can be used by several people until they expire. */
  getInvite(token: string): WatchInvite | null {
    const invite = this.invites.get(token);
    if (!invite || invite.expires < Date.now()) return null;
    return invite;
  }

  private prune(map: Map<string, { expires: number }>): void {
    const now = Date.now();
    for (const [key, value] of map) {
      if (value.expires < now) map.delete(key);
    }
  }
}

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client } from 'discord.js';
import { TelegramService } from '../../core/telegram';
import { DeliveryProvider } from './delivery-tracker.types';

/** Consecutive failed fetches before the owner is told a provider is down. */
export const PROVIDER_FAILURE_THRESHOLD = 5;

export interface ProviderHealth {
  provider: DeliveryProvider;
  status: 'ok' | 'failing' | 'down' | 'unknown';
  consecutiveFailures: number;
  lastSuccessAt: Date | null;
  lastFailureAt: Date | null;
  lastError: string | null;
}

/**
 * Counts consecutive failed fetches per provider. When one reaches the
 * threshold the bot owner gets one message, and one more when the provider
 * answers again. Kept in memory: a restart starts every provider fresh.
 */
@Injectable()
export class ProviderHealthService {
  private readonly logger = new Logger(ProviderHealthService.name);
  private readonly state = new Map<DeliveryProvider, ProviderHealth>();

  constructor(
    private readonly config: ConfigService,
    private readonly telegram: TelegramService,
    private readonly client: Client,
  ) {}

  recordSuccess(provider: DeliveryProvider): void {
    const s = this.get(provider);
    const wasDown = s.consecutiveFailures >= PROVIDER_FAILURE_THRESHOLD;
    s.consecutiveFailures = 0;
    s.lastSuccessAt = new Date();
    if (wasDown) {
      void this.alertOwner(`✅ ${provider} đã hoạt động lại.`);
    }
  }

  /**
   * Whether an error says the provider itself is broken rather than the
   * code: network and HTTP errors, and TypeError/SyntaxError from parsing a
   * response whose shape changed. "Invalid code" errors do not count.
   */
  static isProviderFault(error: unknown): boolean {
    const e = error as any;
    return (
      !!e?.isAxiosError ||
      error instanceof TypeError ||
      error instanceof SyntaxError
    );
  }

  recordFailure(provider: DeliveryProvider, error: unknown): void {
    if (!ProviderHealthService.isProviderFault(error)) return;
    const s = this.get(provider);
    s.consecutiveFailures++;
    s.lastFailureAt = new Date();
    s.lastError = this.describe(error);
    if (s.consecutiveFailures === PROVIDER_FAILURE_THRESHOLD) {
      void this.alertOwner(
        `⚠️ ${provider} lỗi ${s.consecutiveFailures} lần liên tiếp.\nLỗi gần nhất: ${s.lastError}`,
      );
    }
  }

  snapshot(): ProviderHealth[] {
    return Object.values(DeliveryProvider).map((p) => {
      const s = this.state.get(p);
      if (!s) return { ...this.blank(p), status: 'unknown' as const };
      const status =
        s.consecutiveFailures >= PROVIDER_FAILURE_THRESHOLD
          ? 'down'
          : s.consecutiveFailures > 0
            ? 'failing'
            : 'ok';
      return { ...s, status };
    });
  }

  private get(provider: DeliveryProvider): ProviderHealth {
    let s = this.state.get(provider);
    if (!s) {
      s = this.blank(provider);
      this.state.set(provider, s);
    }
    return s;
  }

  private blank(provider: DeliveryProvider): ProviderHealth {
    return {
      provider,
      status: 'ok',
      consecutiveFailures: 0,
      lastSuccessAt: null,
      lastFailureAt: null,
      lastError: null,
    };
  }

  private describe(error: unknown): string {
    const e = error as any;
    const status = e?.response?.status;
    const msg = String(e?.message ?? e ?? 'unknown error');
    return (status ? `HTTP ${status}: ${msg}` : msg).slice(0, 300);
  }

  /** Telegram owner first; the Discord owner when Telegram is not set up. */
  private async alertOwner(text: string): Promise<void> {
    this.logger.warn(text);
    const tgOwner = this.config.get<string>('TELEGRAM_OWNER_ID')?.trim();
    try {
      if (this.telegram.bot && tgOwner) {
        await this.telegram.bot.api.sendMessage(tgOwner, text);
        return;
      }
      const discordOwner = this.config.get<string>('OWNER_ID');
      if (discordOwner && this.client.isReady()) {
        const user = await this.client.users.fetch(discordOwner);
        await user.send(text);
      }
    } catch (err) {
      this.logger.error(`Could not alert owner: ${err}`);
    }
  }
}

import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ADMIN_PREVIEW_CONFIG } from './admin-preview.config';
import type { AdminPreviewConfig } from './admin-preview.config';
import { AdminPreviewRegistry } from './admin-preview.registry';
import type {
  PreviewInput,
  PreviewPlatform,
  PreviewRender,
} from './admin-preview.types';
import { RateLimiter } from './rate-limiter';

export const PROD_CONFIRM_WORD = 'PROD';

export interface SendRequest {
  scenario: string;
  input: PreviewInput;
  platforms: PreviewPlatform[];
  confirm?: string;
}

/** Dry runs and sends, with the prod guards: owner-only chats, limits, audit. */
@Injectable()
export class AdminPreviewService {
  private readonly logger = new Logger('AdminPreview');
  readonly perMinute = new RateLimiter(10, 60 * 1000);
  readonly perDay = new RateLimiter(100, 24 * 60 * 60 * 1000);

  constructor(
    @Inject(ADMIN_PREVIEW_CONFIG) private readonly config: AdminPreviewConfig,
    private readonly registry: AdminPreviewRegistry,
  ) {}

  info() {
    return {
      env: this.config.envLabel,
      isProd: this.config.isProd,
      confirmWord: this.config.isProd ? PROD_CONFIRM_WORD : null,
      telegram: !!this.config.ownerTelegramId,
      scenarios: this.registry.list().map((s) => ({
        id: s.id,
        module: s.module,
        label: s.label,
        description: s.description,
        platforms: s.platforms,
        fields: s.fields,
      })),
    };
  }

  async seed(id: string, input?: PreviewInput): Promise<PreviewInput> {
    return this.scenario(id).seed(cleanInput(input));
  }

  async render(id: string, input: PreviewInput): Promise<PreviewRender> {
    try {
      return await this.scenario(id).render(cleanInput(input));
    } catch (err) {
      throw asBadRequest(err);
    }
  }

  async send(
    req: SendRequest,
    by: string,
  ): Promise<{ sent: PreviewPlatform[] }> {
    const scenario = this.scenario(req.scenario);
    if (this.config.isProd && req.confirm !== PROD_CONFIRM_WORD) {
      throw new BadRequestException(
        `Prod: type ${PROD_CONFIRM_WORD} to confirm the send.`,
      );
    }
    const platforms = [...new Set(req.platforms ?? [])].filter((p) =>
      scenario.platforms.includes(p),
    );
    if (!platforms.length) throw new BadRequestException('Pick a platform.');
    if (platforms.includes('telegram') && !this.config.ownerTelegramId) {
      throw new BadRequestException('TELEGRAM_OWNER_ID is not set.');
    }
    if (!this.perMinute.take(by) || !this.perDay.take(by)) {
      this.audit(by, req.scenario, platforms, 'rate-limited');
      throw new HttpException(
        'Too many sends, wait a bit.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    try {
      // Destination is always the owner: never taken from the request.
      await scenario.send(cleanInput(req.input), platforms, {
        discordUserId: this.config.ownerDiscordId,
        telegramChatId: this.config.ownerTelegramId,
      });
    } catch (err) {
      this.audit(by, req.scenario, platforms, `error: ${errorText(err)}`);
      throw asBadRequest(err);
    }
    this.audit(by, req.scenario, platforms, 'ok');
    return { sent: platforms };
  }

  private scenario(id: string) {
    const s = this.registry.get(String(id));
    if (!s) throw new NotFoundException(`Unknown scenario ${id}`);
    return s;
  }

  private audit(
    by: string,
    scenario: string,
    platforms: string[],
    result: string,
  ): void {
    this.logger.log(
      `[audit] env=${this.config.envLabel} by=${by} scenario=${scenario} to=${platforms.join('+')} result=${result}`,
    );
  }
}

function cleanInput(input: unknown): PreviewInput {
  return input && typeof input === 'object' && !Array.isArray(input)
    ? (input as PreviewInput)
    : {};
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function asBadRequest(err: unknown): HttpException {
  return err instanceof HttpException
    ? err
    : new BadRequestException(errorText(err).slice(0, 500));
}

import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { AppHttpService } from '../../shared/http';
import { ADMIN_PREVIEW_CONFIG } from './admin-preview.config';
import type { AdminPreviewConfig } from './admin-preview.config';
import { RateLimiter } from './rate-limiter';

/** Cookie names, all scoped to /api/admin. */
export const COOKIE = {
  state: 'ap_state',
  pending: 'ap_pending',
  session: 'ap_session',
} as const;

export const SESSION_TTL_MS = 30 * 60 * 1000;
export const STEP_TTL_MS = 10 * 60 * 1000;

type Kind = 'state' | 'pending' | 'session';

export interface SignedPayload {
  k: Kind;
  /** Discord user id (pending/session) or the OAuth state value. */
  v: string;
  exp: number;
  /** CSRF token of a session. */
  csrf?: string;
}

/**
 * Owner-only access in two steps: Discord OAuth must return OWNER_ID, then
 * ADMIN_DASHBOARD_TOKEN must match. Sessions live in HMAC-signed cookies.
 */
@Injectable()
export class AdminAuthService {
  private readonly logger = new Logger('AdminPreview');
  /** Wrong tokens: 5 per 15 minutes for the whole process. */
  readonly tokenAttempts = new RateLimiter(5, 15 * 60 * 1000);

  constructor(
    @Inject(ADMIN_PREVIEW_CONFIG) private readonly config: AdminPreviewConfig,
    private readonly http: AppHttpService,
  ) {}

  get redirectUri(): string {
    return `${this.config.baseUrl}/api/admin/auth/callback`;
  }

  sign(payload: SignedPayload): string {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${body}.${this.mac(body)}`;
  }

  verify(
    value: string | undefined,
    kind: Kind,
    now = Date.now(),
  ): SignedPayload | null {
    if (!value) return null;
    const [body, mac] = value.split('.');
    if (!body || !mac || !safeEqual(mac, this.mac(body))) return null;
    try {
      const payload = JSON.parse(
        Buffer.from(body, 'base64url').toString('utf8'),
      ) as SignedPayload;
      if (payload.k !== kind || typeof payload.exp !== 'number') return null;
      if (payload.exp < now) return null;
      // Sessions belong to the owner only, even if the owner id changes.
      if (kind !== 'state' && payload.v !== this.config.ownerDiscordId) {
        return null;
      }
      return payload;
    } catch {
      return null;
    }
  }

  newState(now = Date.now()): { state: string; cookie: string } {
    const state = randomBytes(24).toString('base64url');
    return {
      state,
      cookie: this.sign({ k: 'state', v: state, exp: now + STEP_TTL_MS }),
    };
  }

  oauthUrl(state: string): string {
    const q = new URLSearchParams({
      client_id: this.config.clientId,
      redirect_uri: this.redirectUri,
      response_type: 'code',
      scope: 'identify',
      state,
    });
    return `https://discord.com/api/oauth2/authorize?${q}`;
  }

  /** Discord user id behind an OAuth code. */
  async discordUserId(code: string): Promise<string> {
    const tokenRes = await this.http.post(
      'https://discord.com/api/oauth2/token',
      new URLSearchParams({
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        grant_type: 'authorization_code',
        code,
        redirect_uri: this.redirectUri,
      }).toString(),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
    );
    const accessToken = (tokenRes.data as { access_token: string })
      .access_token;
    const userRes = await this.http.get('https://discord.com/api/users/@me', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    return String((userRes.data as { id: string }).id);
  }

  isOwner(discordUserId: string): boolean {
    return safeEqual(discordUserId, this.config.ownerDiscordId);
  }

  pendingCookie(discordUserId: string, now = Date.now()): string {
    return this.sign({
      k: 'pending',
      v: discordUserId,
      exp: now + STEP_TTL_MS,
    });
  }

  checkToken(token: unknown): boolean {
    return typeof token === 'string' && safeEqual(token, this.config.token);
  }

  newSession(
    discordUserId: string,
    now = Date.now(),
  ): { cookie: string; csrf: string } {
    const csrf = randomBytes(24).toString('base64url');
    return {
      csrf,
      cookie: this.sign({
        k: 'session',
        v: discordUserId,
        exp: now + SESSION_TTL_MS,
        csrf,
      }),
    };
  }

  warn(message: string): void {
    this.logger.warn(message);
  }

  private mac(body: string): string {
    return createHmac('sha256', this.config.cookieSecret)
      .update(body)
      .digest('base64url');
  }
}

/** Constant-time string compare (hashing first hides the length). */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

/** Minimal Cookie header parser. */
export function parseCookies(
  header: string | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const name = part.slice(0, i).trim();
    if (!name) continue;
    try {
      out[name] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      // ignore malformed values
    }
  }
  return out;
}

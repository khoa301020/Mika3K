import { createHash } from 'node:crypto';

export interface AdminPreviewConfig {
  token: string;
  /** Signs session cookies; changes when the token or JWT_SECRET changes. */
  cookieSecret: Buffer;
  ownerDiscordId: string;
  ownerTelegramId?: string;
  /** Public base URL, e.g. https://mikatest.onrender.com (no trailing slash). */
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  /** Anything but `test`/`local` is treated as prod: banner + typed confirm. */
  isProd: boolean;
  envLabel: string;
}

export const ADMIN_PREVIEW_CONFIG = Symbol('ADMIN_PREVIEW_CONFIG');

export const MIN_TOKEN_LENGTH = 24;

/**
 * The dashboard config, or why it stays off. Off unless every piece is
 * there: it can make the prod bot send messages.
 */
export function readAdminPreviewConfig(
  env: NodeJS.ProcessEnv,
): { config: AdminPreviewConfig } | { disabled: string } {
  if (env.ADMIN_DASHBOARD_ENABLED !== 'true') {
    return { disabled: 'ADMIN_DASHBOARD_ENABLED is not "true"' };
  }
  const token = env.ADMIN_DASHBOARD_TOKEN?.trim() ?? '';
  if (token.length < MIN_TOKEN_LENGTH) {
    return {
      disabled: `ADMIN_DASHBOARD_TOKEN must be at least ${MIN_TOKEN_LENGTH} characters`,
    };
  }
  const ownerDiscordId = env.OWNER_ID?.trim();
  if (!ownerDiscordId) return { disabled: 'OWNER_ID is not set' };
  const baseUrl = env.ADMIN_DASHBOARD_URL?.trim().replace(/\/+$/, '');
  if (!baseUrl || !/^https?:\/\//.test(baseUrl)) {
    return { disabled: 'ADMIN_DASHBOARD_URL is not set (https://host)' };
  }
  const clientId = env.CLIENT_ID?.trim();
  const clientSecret = env.DISCORD_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    return { disabled: 'CLIENT_ID / DISCORD_CLIENT_SECRET are not set' };
  }
  const envLabel = (env.ADMIN_DASHBOARD_ENV?.trim() || 'prod').toLowerCase();
  return {
    config: {
      token,
      cookieSecret: createHash('sha256')
        .update(`admin-preview:${token}:${env.JWT_SECRET ?? ''}`)
        .digest(),
      ownerDiscordId,
      ownerTelegramId: env.TELEGRAM_OWNER_ID?.trim() || undefined,
      baseUrl,
      clientId,
      clientSecret,
      isProd: envLabel !== 'test' && envLabel !== 'local',
      envLabel,
    },
  };
}

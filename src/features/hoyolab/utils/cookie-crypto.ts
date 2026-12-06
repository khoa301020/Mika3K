import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'crypto';

/** Prefix of an encrypted cookie: `enc:v1:<iv>:<tag>:<ciphertext>` (base64). */
export const ENCRYPTED_PREFIX = 'enc:v1:';

/**
 * Key for HoYoLAB cookies at rest. HOYOLAB_COOKIE_KEY wins; JWT_SECRET is the
 * fallback so existing deploys work without a new secret. Changing whichever
 * one is in use makes stored cookies unreadable (users must save again).
 */
export function cookieKey(env: NodeJS.ProcessEnv = process.env): Buffer {
  const secret = env.HOYOLAB_COOKIE_KEY?.trim() || env.JWT_SECRET?.trim();
  if (!secret) throw new Error('HOYOLAB_COOKIE_KEY / JWT_SECRET is not set');
  return createHash('sha256').update(`hoyolab-cookie:${secret}`).digest();
}

export const isEncryptedCookie = (value: string | null | undefined): boolean =>
  !!value && value.startsWith(ENCRYPTED_PREFIX);

export function encryptCookie(plain: string, key = cookieKey()): string {
  if (isEncryptedCookie(plain)) return plain;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `${ENCRYPTED_PREFIX}${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${ct.toString('base64')}`;
}

/** Legacy raw cookies pass through unchanged. Throws if the key is wrong. */
export function decryptCookie(stored: string, key = cookieKey()): string {
  if (!isEncryptedCookie(stored)) return stored;
  const [iv, tag, ct] = stored.slice(ENCRYPTED_PREFIX.length).split(':');
  const decipher = createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(iv, 'base64'),
  );
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(ct, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

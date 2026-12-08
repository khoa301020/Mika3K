import { Injectable, Logger } from '@nestjs/common';
import { constants, createHash, publicEncrypt, randomInt } from 'crypto';
import { AppHttpService } from '../../shared/http';

/**
 * HoYoLAB app login (email + password → stoken_v2) and stoken → cookie
 * refresh. Ported from thesadru/genshin.py (client/components/auth,
 * utility/auth.py, utility/ds.py, client/routes.py). These are the mobile
 * app's internal APIs: HoYoverse can change keys, salts or versions.
 */

export const APP_LOGIN_URL =
  'https://sg-public-api.hoyoverse.com/account/ma-passport/api/appLoginByPassword';
export const COOKIE_V2_REFRESH_URL =
  'https://sg-public-api.hoyoverse.com/account/ma-passport/token/getBySToken';
export const SEND_EMAIL_CODE_URL =
  'https://sg-public-api.hoyoverse.com/account/ma-verifier/api/createEmailCaptchaByActionTicket';
export const VERIFY_EMAIL_URL =
  'https://sg-public-api.hoyoverse.com/account/ma-verifier/api/verifyActionTicketPartly';

const APP_ID = 'c9oqaq3s3gu8';
const APP_LOGIN_SALT = 'IZPgfb0dRPtBeLuFkdDznSZ6f4wWt6y2';

/** genshin.py LOGIN_KEY_TYPE_1 (overseas). */
const LOGIN_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA4PMS2JVMwBsOIrYWRluY
wEiFZL7Aphtm9z5Eu/anzJ09nB00uhW+ScrDWFECPwpQto/GlOJYCUwVM/raQpAj
/xvcjK5tNVzzK94mhk+j9RiQ+aWHaTXmOgurhxSp3YbwlRDvOgcq5yPiTz0+kSeK
ZJcGeJ95bvJ+hJ/UMP0Zx2qB5PElZmiKvfiNqVUk8A8oxLJdBB5eCpqWV6CUqDKQ
KSQP4sM0mZvQ1Sr4UcACVcYgYnCbTZMWhJTWkrNXqI8TMomekgny3y+d6NX/cFa6
6jozFIF4HCX5aW8bp8C8vq2tFvFbleQ/Q3CU56EWWKMrOcpmFtRmC18s9biZBVR/
8QIDAQAB
-----END PUBLIC KEY-----`;

const APP_LOGIN_HEADERS = {
  'x-rpc-app_id': APP_ID,
  'x-rpc-client_type': '2',
  'x-rpc-aigis_v4': 'true',
  'x-rpc-app_version': '4.8.0',
  'x-rpc-sdk_version': '2.2.0',
  'Content-Type': 'application/json',
};

const ALNUM = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const randomString = (chars: string, n: number) =>
  Array.from({ length: n }, () => chars[randomInt(chars.length)]).join('');

/** 16-char id; reuse it for one login or HoYoLAB re-asks for email codes. */
export const newDeviceId = () =>
  randomString('abcdefghijklmnopqrstuvwxyz0123456789', 16);

/** RSA PKCS#1 v1.5 + base64, like genshin.py encrypt_credentials(…, 1). */
export function encryptCredential(text: string): string {
  return publicEncrypt(
    { key: LOGIN_PUBLIC_KEY, padding: constants.RSA_PKCS1_PADDING },
    Buffer.from(text, 'utf8'),
  ).toString('base64');
}

/** DS for app login: md5 over the exact compact body that is sent. */
export function appLoginDS(
  body: string,
  t = Math.floor(Date.now() / 1000),
  r = randomString(ALNUM, 6),
): string {
  const h = createHash('md5')
    .update(`salt=${APP_LOGIN_SALT}&t=${t}&r=${r}&b=${body}&q=`)
    .digest('hex');
  return `${t},${r},${h}`;
}

/** DS without body (genshin.py generate_dynamic_secret with app_login salt). */
export function plainDS(
  t = Math.floor(Date.now() / 1000),
  r = randomString(ALNUM, 6),
): string {
  const h = createHash('md5')
    .update(`salt=${APP_LOGIN_SALT}&t=${t}&r=${r}`)
    .digest('hex');
  return `${t},${r},${h}`;
}

export interface IEncryptedLogin {
  account: string;
  password: string;
}

export interface IActionTicket {
  risk_ticket: string;
  /** JSON string: { ticket, verify_type } */
  verify_str: string;
}

/** `x-rpc-aigis` challenge: Geetest params for the user to solve. */
export interface IAigisChallenge {
  session_id: string;
  mmt_type: number;
  /** Geetest init params (v3: gt/challenge/new_captcha, v4: captcha_id). */
  data: Record<string, any>;
}

/** Parse the `x-rpc-aigis` response header (exported for tests). */
export function parseAigisHeader(raw: unknown): IAigisChallenge | undefined {
  if (typeof raw !== 'string' || !raw) return undefined;
  try {
    const j = JSON.parse(raw);
    const data = typeof j.data === 'string' ? JSON.parse(j.data) : j.data;
    if (!j.session_id || !data) return undefined;
    return { session_id: j.session_id, mmt_type: Number(j.mmt_type), data };
  } catch {
    return undefined;
  }
}

/** Header value to resubmit a login with a solved captcha. */
const V4_FIELDS = [
  'captcha_id',
  'lot_number',
  'pass_token',
  'gen_time',
  'captcha_output',
];

/**
 * Header value to resubmit a login with a solved captcha. Mirrors
 * genshin.py: `session_id;base64(json.dumps(...))` with Python's default
 * separators and the Geetest v4 field order.
 */
export function aigisHeaderValue(
  sessionId: string,
  result: Record<string, unknown>,
): string {
  const keys = V4_FIELDS.every((k) => k in result)
    ? V4_FIELDS
    : Object.keys(result);
  const json = `{${keys
    .map((k) => `${JSON.stringify(k)}: ${JSON.stringify(result[k])}`)
    .join(', ')}}`;
  return `${sessionId};${Buffer.from(json).toString('base64')}`;
}

export type TAppLoginResult =
  | { kind: 'ok'; stoken: string; mid: string; aid: string }
  | { kind: 'email'; ticket: IActionTicket }
  | { kind: 'captcha'; aigis?: IAigisChallenge }
  | { kind: 'error'; retcode: number; message: string };

export interface IHoyoTokens {
  cookieToken?: string;
  ltoken?: string;
}

/** Interpret an appLoginByPassword answer (exported for tests). */
export function parseAppLoginResponse(
  body: any,
  headers: Record<string, any>,
): TAppLoginResult {
  const retcode = body?.retcode ?? -1;
  if (retcode === 0) {
    const d = body.data ?? {};
    return {
      kind: 'ok',
      stoken: d.token?.token,
      mid: d.user_info?.mid,
      aid: String(d.user_info?.aid ?? ''),
    };
  }
  if (retcode === -3239) {
    try {
      const t = JSON.parse(headers['x-rpc-verify']);
      return { kind: 'email', ticket: t };
    } catch {
      return {
        kind: 'error',
        retcode,
        message: 'Thiếu thông tin xác minh email',
      };
    }
  }
  if (retcode === -3101)
    return { kind: 'captcha', aigis: parseAigisHeader(headers['x-rpc-aigis']) };
  return { kind: 'error', retcode, message: body?.message ?? 'Unknown' };
}

/** "account_id_v2=…; account_mid_v2=…; …" from a fresh login. */
export function buildCookieFromTokens(
  aid: string,
  mid: string,
  tokens: IHoyoTokens,
): string {
  return [
    tokens.cookieToken && `cookie_token_v2=${tokens.cookieToken}`,
    `account_id_v2=${aid}`,
    `account_mid_v2=${mid}`,
    tokens.ltoken && `ltoken_v2=${tokens.ltoken}`,
    `ltuid_v2=${aid}`,
    `ltmid_v2=${mid}`,
  ]
    .filter(Boolean)
    .join('; ');
}

/** Replace (or add) keys in a `k=v; k=v` cookie string. */
export function patchCookie(
  cookie: string,
  patch: Record<string, string | undefined>,
): string {
  const parts = cookie
    .split(';')
    .map((p) => p.trim())
    .filter(Boolean);
  for (const [k, v] of Object.entries(patch)) {
    if (!v) continue;
    const i = parts.findIndex((p) => p.startsWith(`${k}=`));
    if (i >= 0) parts[i] = `${k}=${v}`;
    else parts.push(`${k}=${v}`);
  }
  return parts.join('; ');
}

@Injectable()
export class HoyolabAuthService {
  private readonly logger = new Logger(HoyolabAuthService.name);

  constructor(private readonly http: AppHttpService) {}

  /** Credentials are RSA-encrypted right away; plain text is never kept. */
  encrypt(email: string, password: string): IEncryptedLogin {
    return {
      account: encryptCredential(email),
      password: encryptCredential(password),
    };
  }

  async appLogin(
    creds: IEncryptedLogin,
    deviceId: string,
    ticket?: IActionTicket,
    aigis?: string,
  ): Promise<TAppLoginResult> {
    const body = JSON.stringify({
      account: creds.account,
      password: creds.password,
    });
    const headers: Record<string, string> = {
      ...APP_LOGIN_HEADERS,
      'x-rpc-device_id': deviceId,
      ds: appLoginDS(body),
    };
    if (ticket)
      headers['x-rpc-verify'] = JSON.stringify({
        risk_ticket: ticket.risk_ticket,
        verify_str: ticket.verify_str,
      });
    if (aigis) headers['x-rpc-aigis'] = aigis;
    try {
      const res = await this.http.post(APP_LOGIN_URL, body, {
        headers,
        transformRequest: [(d) => d],
        validateStatus: () => true,
      });
      if (aigis || res.data?.retcode !== 0)
        this.logger.log(
          `appLogin${aigis ? ' (captcha retry)' : ''}: retcode=${res.data?.retcode} msg=${res.data?.message} headers=[${Object.keys(
            res.headers ?? {},
          )
            .filter((k) => k.startsWith('x-rpc'))
            .join(',')}]`,
        );
      return parseAppLoginResponse(res.data, res.headers as any);
    } catch (e) {
      this.logger.warn(`appLogin: ${(e as Error)?.message}`);
      return { kind: 'error', retcode: -1, message: 'Lỗi mạng' };
    }
  }

  private ticketValue(ticket: IActionTicket): string {
    try {
      return JSON.parse(ticket.verify_str).ticket;
    } catch {
      return ticket.verify_str;
    }
  }

  /** Ask HoYoLAB to (re)send the email code. */
  async sendEmailCode(ticket: IActionTicket): Promise<number> {
    const res = await this.http.post(
      SEND_EMAIL_CODE_URL,
      {
        action_type: 'verify_for_component',
        action_ticket: this.ticketValue(ticket),
      },
      {
        headers: { 'x-rpc-app_id': APP_ID, 'x-rpc-client_type': '2' },
        validateStatus: () => true,
      },
    );
    return res.data?.retcode ?? -1;
  }

  async verifyEmailCode(
    ticket: IActionTicket,
    code: string,
  ): Promise<{ retcode: number; message: string }> {
    const res = await this.http.post(
      VERIFY_EMAIL_URL,
      {
        action_type: 'verify_for_component',
        action_ticket: this.ticketValue(ticket),
        email_captcha: code.trim(),
        verify_method: 2,
      },
      {
        headers: { 'x-rpc-app_id': APP_ID, 'x-rpc-client_type': '2' },
        validateStatus: () => true,
      },
    );
    return {
      retcode: res.data?.retcode ?? -1,
      message: res.data?.message ?? '',
    };
  }

  /** stoken + mid → fresh cookie_token_v2 (type 4) and ltoken_v2 (type 2). */
  async tokensByStoken(stoken: string, mid: string): Promise<IHoyoTokens> {
    const res = await this.http.post(
      COOKIE_V2_REFRESH_URL,
      { dst_token_types: [2, 4] },
      {
        headers: {
          'x-rpc-app_id': APP_ID,
          ds: plainDS(),
          cookie: `stoken=${stoken}; mid=${mid}`,
        },
        validateStatus: () => true,
      },
    );
    if (res.data?.retcode !== 0)
      throw new Error(
        `getBySToken retcode ${res.data?.retcode}: ${res.data?.message}`,
      );
    const out: IHoyoTokens = {};
    for (const t of res.data?.data?.tokens ?? []) {
      if (t.token_type === 4) out.cookieToken = t.token;
      if (t.token_type === 2) out.ltoken = t.token;
    }
    return out;
  }
}

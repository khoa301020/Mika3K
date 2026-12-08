import { captchaBaseUrl } from '../../src/features/hoyolab/hoyolab-captcha.controller';
import { createHash } from 'crypto';
import {
  appLoginDS,
  buildCookieFromTokens,
  encryptCredential,
  newDeviceId,
  parseAppLoginResponse,
  aigisHeaderValue,
  patchCookie,
  plainDS,
} from '../../src/features/hoyolab/hoyolab-auth.service';

const SALT = 'IZPgfb0dRPtBeLuFkdDznSZ6f4wWt6y2';

describe('hoyolab app login helpers', () => {
  it('DS hashes salt, time, random and the exact body', () => {
    const body = '{"account":"a","password":"b"}';
    const ds = appLoginDS(body, 1700000000, 'abcDEF');
    const md5 = createHash('md5')
      .update(`salt=${SALT}&t=1700000000&r=abcDEF&b=${body}&q=`)
      .digest('hex');
    expect(ds).toBe(`1700000000,abcDEF,${md5}`);
    expect(plainDS(1, 'xyz123')).toBe(
      `1,xyz123,${createHash('md5').update(`salt=${SALT}&t=1&r=xyz123`).digest('hex')}`,
    );
  });

  it('RSA-encrypts credentials to a 2048-bit base64 blob, randomised', () => {
    const a = encryptCredential('secret');
    expect(Buffer.from(a, 'base64')).toHaveLength(256);
    expect(encryptCredential('secret')).not.toBe(a);
    expect(newDeviceId()).toMatch(/^[a-z0-9]{16}$/);
  });

  it('parses success, email verification, captcha and errors', () => {
    expect(
      parseAppLoginResponse(
        {
          retcode: 0,
          data: { token: { token: 'ST' }, user_info: { aid: 1, mid: 'M' } },
        },
        {},
      ),
    ).toEqual({ kind: 'ok', stoken: 'ST', mid: 'M', aid: '1' });
    expect(
      parseAppLoginResponse(
        { retcode: -3239 },
        {
          'x-rpc-verify':
            '{"risk_ticket":"r","verify_str":"{\\"ticket\\":\\"t\\"}"}',
        },
      ),
    ).toMatchObject({ kind: 'email', ticket: { risk_ticket: 'r' } });
    expect(parseAppLoginResponse({ retcode: -3101 }, {})).toEqual({
      kind: 'captcha',
      aigis: undefined,
    });
    expect(
      parseAppLoginResponse(
        { retcode: -3101 },
        {
          'x-rpc-aigis': JSON.stringify({
            session_id: 'S',
            mmt_type: 1,
            data: JSON.stringify({ gt: 'G', challenge: 'C' }),
          }),
        },
      ),
    ).toEqual({
      kind: 'captcha',
      aigis: {
        session_id: 'S',
        mmt_type: 1,
        data: { gt: 'G', challenge: 'C' },
      },
    });
    expect(aigisHeaderValue('S', { a: 1 })).toBe(
      'S;' + Buffer.from('{"a": 1}').toString('base64'),
    );
    expect(
      parseAppLoginResponse({ retcode: -3208, message: 'wrong pw' }, {}),
    ).toEqual({ kind: 'error', retcode: -3208, message: 'wrong pw' });
  });

  it('builds and patches cookie strings', () => {
    const c = buildCookieFromTokens('1', 'M', {
      cookieToken: 'CT',
      ltoken: 'LT',
    });
    expect(c).toBe(
      'cookie_token_v2=CT; account_id_v2=1; account_mid_v2=M; ltoken_v2=LT; ltuid_v2=1; ltmid_v2=M',
    );
    expect(
      patchCookie(c, { cookie_token_v2: 'NEW', ltoken_v2: undefined }),
    ).toBe(
      'cookie_token_v2=NEW; account_id_v2=1; account_mid_v2=M; ltoken_v2=LT; ltuid_v2=1; ltmid_v2=M',
    );
    expect(patchCookie('a=1', { b: '2' })).toBe('a=1; b=2');
  });

  it('picks the captcha base URL', () => {
    expect(captchaBaseUrl({ HOYOLAB_PUBLIC_URL: 'https://a.x/' })).toBe(
      'https://a.x',
    );
    expect(
      captchaBaseUrl({ NF_HOSTS: 'p01--bot--abc.code.run,example.com' }),
    ).toBe('https://p01--bot--abc.code.run');
    expect(captchaBaseUrl({})).toBe('');
  });
});

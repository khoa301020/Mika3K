import {
  normalizeHoyolabCookie,
  parseCookieInput,
} from '../../src/features/hoyolab/utils/cookie-parse';
import { discordToTelegramHtml } from '../../src/features/hoyolab/hoyolab-telegram.format';
import {
  HoyolabNotifier,
  resolveVia,
} from '../../src/features/hoyolab/hoyolab.notifier';

const COOKIE =
  'mi18nLang=en-us; ltoken_v2=lt; ltuid_v2=1; cookie_token_v2=ct; account_id_v2=1; _ga=x';

describe('hoyolab cookie input', () => {
  it('accepts plain, header, cURL and JSON formats', () => {
    for (const input of [
      COOKIE,
      `Cookie: ${COOKIE}`,
      `curl 'https://bbs-api-os.hoyolab.com/x' -H 'accept: */*' -H 'cookie: ${COOKIE}' --compressed`,
      `curl 'https://x' -b '${COOKIE}'`,
      JSON.stringify([
        { name: 'cookie_token_v2', value: 'ct' },
        { name: 'account_id_v2', value: '1' },
        { name: 'ltoken_v2', value: 'lt' },
        { name: 'ltuid_v2', value: '1' },
      ]),
    ]) {
      expect(parseCookieInput(input)).toMatchObject({
        cookie_token_v2: 'ct',
        ltoken_v2: 'lt',
      });
    }
  });

  it('keeps only HoYoLAB keys and requires both token pairs', () => {
    expect(normalizeHoyolabCookie(COOKIE)).toEqual({
      ok: true,
      cookie: 'cookie_token_v2=ct; account_id_v2=1; ltoken_v2=lt; ltuid_v2=1',
    });
    const noL = normalizeHoyolabCookie('cookie_token_v2=ct; account_id_v2=1');
    expect(noL.ok).toBe(false);
    expect((noL as any).reason).toContain('ltoken_v2');
    expect(normalizeHoyolabCookie('ltoken_v2=lt; ltuid_v2=1').ok).toBe(false);
  });
});

describe('discordToTelegramHtml', () => {
  it('converts bold, code, timestamps and escapes HTML', () => {
    const out = discordToTelegramHtml(
      '⚡ **a<b** `x` — đầy <t:1767935244:R> <https://h.com>',
    );
    expect(out).toContain('<b>a&lt;b</b>');
    expect(out).toContain('<code>x</code>');
    expect(out).toContain('lúc 12:07');
    expect(out).toContain('https://h.com');
    expect(out).not.toContain('<t:');
  });
});

describe('HoyolabNotifier routing', () => {
  function setup(tgEnabled = true, tgFails = false) {
    const sent: string[] = [];
    const client = {
      users: {
        fetch: async () => ({ send: async () => sent.push('discord') }),
      },
    } as any;
    const telegram = {
      enabled: tgEnabled,
      bot: {
        api: {
          sendMessage: async () => {
            if (tgFails) throw new Error('blocked');
            sent.push('telegram');
          },
        },
      },
    } as any;
    return { sent, n: new HoyolabNotifier(client, telegram) };
  }

  it.each([
    ['discord', '42', ['discord']],
    ['telegram', '42', ['telegram']],
    ['both', '42', ['telegram', 'discord']],
    ['telegram', null, ['discord']],
  ])('via=%s telegramId=%s', async (via, telegramId, expected) => {
    const { sent, n } = setup();
    await n.send(
      { userId: '1', notifyVia: via as any, telegramId },
      'stamina',
      'hi',
    );
    expect(sent).toEqual(expected);
  });

  it('falls back to Discord when Telegram fails or is disabled', async () => {
    let s = setup(true, true);
    await s.n.send(
      { userId: '1', notifyVia: 'telegram', telegramId: '9' },
      'stamina',
      'x',
    );
    expect(s.sent).toEqual(['discord']);
    s = setup(false);
    await s.n.send(
      { userId: '1', notifyVia: 'telegram', telegramId: '9' },
      'stamina',
      'x',
    );
    expect(s.sent).toEqual(['discord']);
  });
});

describe('per-kind routing', () => {
  it('uses the override, then the default, then Discord', () => {
    const user = {
      notifyVia: 'telegram' as const,
      notifyChannels: { redeem: 'none' as const, stamina: 'both' as const },
    };
    expect(resolveVia(user, 'redeem')).toBe('none');
    expect(resolveVia(user, 'stamina')).toBe('both');
    expect(resolveVia(user, 'dailyTasks')).toBe('telegram');
    expect(resolveVia({}, 'cookie')).toBe('discord');
  });

  it("sends nothing for 'none'", async () => {
    const sent: string[] = [];
    const n = new HoyolabNotifier(
      {
        users: { fetch: async () => ({ send: async () => sent.push('d') }) },
      } as any,
      {
        enabled: true,
        bot: { api: { sendMessage: async () => sent.push('t') } },
      } as any,
    );
    const ok = await n.send(
      { userId: '1', telegramId: '9', notifyChannels: { redeem: 'none' } },
      'redeem',
      'x',
    );
    expect(ok).toBe(false);
    expect(sent).toEqual([]);
  });
});

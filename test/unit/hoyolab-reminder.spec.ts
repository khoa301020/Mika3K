import {
  DEFAULT_REMINDER_SETTINGS,
  evaluateReminders,
  extractStamina,
  isCookieExpiredRetcode,
  staminaThreshold,
} from '../../src/features/hoyolab/hoyolab-reminder.logic';
import {
  decryptCookie,
  encryptCookie,
  isEncryptedCookie,
} from '../../src/features/hoyolab/utils/cookie-crypto';
import { createHash } from 'crypto';

const genshin = (resin: number, over: any = {}) => ({
  current_resin: resin,
  max_resin: 200,
  resin_recovery_time: String((200 - resin) * 480),
  expeditions: [],
  current_home_coin: 100,
  max_home_coin: 2400,
  ...over,
});

describe('hoyolab reminder logic', () => {
  const s = DEFAULT_REMINDER_SETTINGS;

  it('reads stamina for all three games', () => {
    expect(extractStamina('genshin', genshin(150))).toMatchObject({
      current: 150,
      max: 200,
    });
    expect(
      extractStamina('hsr', { current_stamina: 10, max_stamina: 300 }),
    ).toMatchObject({ current: 10, max: 300 });
    expect(
      extractStamina('zzz', {
        energy: { progress: { current: 230, max: 240 }, restore: 3600 },
      }),
    ).toEqual({ current: 230, max: 240, secondsToFull: 3600 });
    expect(extractStamina('zzz', {})).toBeNull();
  });

  it('defaults threshold to max - 10 and clamps custom values', () => {
    expect(staminaThreshold('genshin', 200, s)).toBe(190);
    expect(
      staminaThreshold('genshin', 200, { ...s, thresholds: { genshin: 999 } }),
    ).toBe(200);
    expect(
      staminaThreshold('hsr', 300, { ...s, thresholds: { hsr: 120 } }),
    ).toBe(120);
  });

  it('notifies once per fill cycle', () => {
    const first = evaluateReminders('genshin', genshin(195), s, {});
    expect(first.alerts).toHaveLength(1);
    expect(first.alerts[0]).toContain('195/200');

    const again = evaluateReminders('genshin', genshin(200), s, first.next);
    expect(again.alerts).toHaveLength(0);

    const spent = evaluateReminders('genshin', genshin(40), s, again.next);
    expect(spent.alerts).toHaveLength(0);
    expect(spent.next.stamina).toBe(false);

    const refill = evaluateReminders('genshin', genshin(191), s, spent.next);
    expect(refill.alerts).toHaveLength(1);
  });

  it('alerts when all expeditions finish and realm currency caps', () => {
    const note = genshin(0, {
      expeditions: [{ status: 'Finished' }, { status: 'Finished' }],
      current_home_coin: 2400,
    });
    const r = evaluateReminders('genshin', note, s, {});
    expect(r.alerts).toHaveLength(2);
    expect(evaluateReminders('genshin', note, s, r.next).alerts).toHaveLength(
      0,
    );

    const ongoing = genshin(0, {
      expeditions: [{ status: 'Finished' }, { status: 'Ongoing' }],
    });
    expect(evaluateReminders('genshin', ongoing, s, {}).alerts).toHaveLength(0);
  });

  it('respects disabled settings', () => {
    expect(
      evaluateReminders('genshin', genshin(200), { ...s, enabled: false }, {})
        .alerts,
    ).toHaveLength(0);
    const hsr = {
      current_stamina: 0,
      max_stamina: 300,
      expeditions: [{ status: 'Finished' }],
    };
    expect(
      evaluateReminders('hsr', hsr, { ...s, expeditions: false }, {}).alerts,
    ).toHaveLength(0);
  });

  it('recognises expired-cookie retcodes', () => {
    expect(isCookieExpiredRetcode(-100)).toBe(true);
    expect(isCookieExpiredRetcode(0)).toBe(false);
  });
});

describe('hoyolab cookie crypto', () => {
  const key = createHash('sha256').update('k').digest();

  it('round-trips and is not plain text', () => {
    const enc = encryptCookie('cookie_token=abc; account_id=1; ', key);
    expect(isEncryptedCookie(enc)).toBe(true);
    expect(enc).not.toContain('abc');
    expect(decryptCookie(enc, key)).toBe('cookie_token=abc; account_id=1; ');
    expect(encryptCookie(enc, key)).toBe(enc);
  });

  it('passes legacy raw cookies through and rejects a wrong key', () => {
    expect(decryptCookie('cookie_token=raw', key)).toBe('cookie_token=raw');
    const enc = encryptCookie('x', key);
    const other = createHash('sha256').update('other').digest();
    expect(() => decryptCookie(enc, other)).toThrow();
  });
});

describe('redeem login retcode', () => {
  it('-1071 stops redeeming only, not the whole cookie', () => {
    const {
      isRedeemLoginRetcode,
    } = require('../../src/features/hoyolab/hoyolab-reminder.logic');
    expect(isRedeemLoginRetcode(-1071)).toBe(true);
    expect(isCookieExpiredRetcode(-1071)).toBe(false);
    expect(isCookieExpiredRetcode(-100)).toBe(true);
  });
});

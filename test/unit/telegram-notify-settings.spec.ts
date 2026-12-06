import { DeliveryStatus } from '../../src/features/delivery-tracker/delivery-tracker.types';
import {
  isNight,
  TelegramNotifySettingsService,
} from '../../src/features/delivery-tracker/telegram/telegram-notify-settings.service';
import { TelegramTrackFormatter } from '../../src/features/delivery-tracker/telegram/telegram-track.formatter';
import { makeRecord, makeTracker } from './helpers';

/** 2026-01-09 at the given hour in Asia/Ho_Chi_Minh (UTC+7). */
const vnTime = (hour: number) =>
  new Date(Date.UTC(2026, 0, 9, hour - 7 < 0 ? hour + 17 : hour - 7));

const service = (settings: { quietTransit?: boolean; quietNight?: boolean }) =>
  new TelegramNotifySettingsService(
    { enabled: false } as any,
    {
      findOne: () => ({ lean: () => Promise.resolve(settings) }),
    } as any,
  );

const update = (status: DeliveryStatus) =>
  ({
    kind: 'update',
    doc: makeTracker(),
    record: makeRecord(),
    status,
    photos: [],
  }) as const;

describe('quiet notifications', () => {
  it('detects the 22:00–07:00 night window in Vietnam time', () => {
    expect(isNight(vnTime(23))).toBe(true);
    expect(isNight(vnTime(3))).toBe(true);
    expect(isNight(vnTime(7))).toBe(false);
    expect(isNight(vnTime(21))).toBe(false);
  });

  it('rings for everything by default', async () => {
    const s = service({});
    expect(
      await s.isSilent('1', update(DeliveryStatus.IN_TRANSIT), vnTime(23)),
    ).toBe(false);
  });

  it('silences only in-transit updates when quietTransit is on', async () => {
    const s = service({ quietTransit: true });
    const day = vnTime(12);
    expect(await s.isSilent('1', update(DeliveryStatus.IN_TRANSIT), day)).toBe(
      true,
    );
    expect(
      await s.isSilent('1', update(DeliveryStatus.OUT_FOR_DELIVERY), day),
    ).toBe(false);
    expect(await s.isSilent('1', update(DeliveryStatus.DELIVERED), day)).toBe(
      false,
    );
    expect(
      await s.isSilent('1', { kind: 'stale', doc: makeTracker() }, day),
    ).toBe(false);
  });

  it('silences everything at night when quietNight is on', async () => {
    const s = service({ quietNight: true });
    expect(
      await s.isSilent('1', update(DeliveryStatus.DELIVERED), vnTime(1)),
    ).toBe(true);
    expect(
      await s.isSilent('1', update(DeliveryStatus.IN_TRANSIT), vnTime(12)),
    ).toBe(false);
  });

  it('bolds milestone events in the update message', () => {
    const f = new TelegramTrackFormatter();
    const out = f.update(
      makeTracker(),
      makeRecord(),
      DeliveryStatus.OUT_FOR_DELIVERY,
    );
    expect(out).toContain('└ <b>Đơn hàng đang được vận chuyển</b>');
    const plain = f.update(
      makeTracker(),
      makeRecord(),
      DeliveryStatus.IN_TRANSIT,
    );
    expect(plain).toContain('└ Đơn hàng đang được vận chuyển');
  });
});

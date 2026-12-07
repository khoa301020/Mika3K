import { DeliveryStatus } from '../../src/features/delivery-tracker/delivery-tracker.types';
import {
  isAwaitingPickup,
  TelegramQrPinService,
} from '../../src/features/delivery-tracker/telegram/telegram-qr-pin.service';

/** Pin service over an in-memory collection and a fake carrier. */
function setup(status: DeliveryStatus = DeliveryStatus.PENDING) {
  let pins: any[] = [];
  const match = (q: any) => (p: any) =>
    (!q.code?.$in || q.code.$in.includes(p.code)) &&
    (!q.chatId || p.chatId === q.chatId);
  const pinModel = {
    updateOne: (q: any, { $set }: any) => {
      const found = pins.find(
        (p) => p.chatId === q.chatId && p.messageId === q.messageId,
      );
      if (found) Object.assign(found, $set);
      else pins.push({ ...q, ...$set, createdAt: new Date() });
      return Promise.resolve();
    },
    find: (q: any = {}) => ({
      lean: () => Promise.resolve(pins.filter(match(q))),
    }),
    deleteOne: (q: any) => {
      pins = pins.filter(
        (p) => !(p.chatId === q.chatId && p.messageId === q.messageId),
      );
      return Promise.resolve();
    },
  };
  const api = {
    pinChatMessage: jest.fn().mockResolvedValue(true),
    unpinChatMessage: jest.fn().mockResolvedValue(true),
  };
  const provider = {
    fetchTracking: jest.fn().mockResolvedValue([{}]),
    resolveStatus: jest.fn(() => status),
  };
  const helper = {
    detectProvider: () => 'SPX',
    getProvider: () => provider,
  };
  const service = new TelegramQrPinService(
    { bot: { api }, enabled: true } as any,
    helper as any,
    pinModel as any,
  );
  return {
    service,
    api,
    provider,
    pins: () => pins,
    setStatus: (s: DeliveryStatus) => (status = s),
  };
}

describe('TelegramQrPinService', () => {
  it('awaits pickup only while pending', () => {
    expect(isAwaitingPickup(DeliveryStatus.PENDING)).toBe(true);
    expect(isAwaitingPickup(undefined)).toBe(true);
    expect(isAwaitingPickup(DeliveryStatus.IN_TRANSIT)).toBe(false);
    expect(isAwaitingPickup(DeliveryStatus.CANCELLED)).toBe(false);
  });

  it('pins silently and stores the pin', async () => {
    const t = setup();
    await t.service.pin('-100', 7, 'spxvn1');
    expect(t.api.pinChatMessage).toHaveBeenCalledWith('-100', 7, {
      disable_notification: true,
    });
    expect(t.pins()).toMatchObject([
      { chatId: '-100', messageId: 7, code: 'SPXVN1' },
    ]);
  });

  it('skips quietly without the pin right', async () => {
    const t = setup();
    t.api.pinChatMessage.mockRejectedValueOnce(new Error('not enough rights'));
    await t.service.pin('-100', 7, 'SPXVN1');
    expect(t.pins()).toEqual([]);
  });

  it('unpins a code in one chat only', async () => {
    const t = setup();
    await t.service.pin('-100', 7, 'SPXVN1');
    await t.service.pin('-200', 8, 'SPXVN1');
    await t.service.pin('-100', 9, 'SPXVN2');
    expect(await t.service.unpinCodes(['SPXVN1', undefined], '-100')).toBe(1);
    expect(t.api.unpinChatMessage).toHaveBeenCalledWith('-100', 7);
    expect(t.pins().map((p) => p.messageId)).toEqual([8, 9]);
  });

  it('pickup check keeps waiting codes and unpins picked-up ones everywhere', async () => {
    const t = setup(DeliveryStatus.PENDING);
    await t.service.pin('-100', 7, 'SPXVN1');
    await t.service.pin('-200', 8, 'SPXVN1');
    await t.service.checkPickups();
    expect(t.pins()).toHaveLength(2);
    expect(t.provider.fetchTracking).toHaveBeenCalledTimes(1); // once per code

    t.setStatus(DeliveryStatus.IN_TRANSIT);
    await t.service.checkPickups();
    expect(t.pins()).toEqual([]);
    expect(t.api.unpinChatMessage).toHaveBeenCalledTimes(2);
  });

  it('drops pins older than two weeks', async () => {
    const t = setup(DeliveryStatus.PENDING);
    await t.service.pin('-100', 7, 'SPXVN1');
    t.pins()[0].createdAt = new Date(Date.now() - 15 * 24 * 3600 * 1000);
    await t.service.checkPickups();
    expect(t.pins()).toEqual([]);
    expect(t.provider.fetchTracking).not.toHaveBeenCalled();
  });
});

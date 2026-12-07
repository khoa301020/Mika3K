import { DeliveryStatus } from '../../src/features/delivery-tracker/delivery-tracker.types';
import {
  isAwaitingPickup,
  TelegramTrackerUiService,
} from '../../src/features/delivery-tracker/telegram/telegram-tracker-ui.service';
import { makeTracker } from './helpers';

function setup() {
  const api = {
    pinChatMessage: jest.fn().mockResolvedValue(true),
    unpinChatMessage: jest.fn().mockResolvedValue(true),
  };
  const trackerService = {
    addTelegramPin: jest.fn().mockResolvedValue(undefined),
    removeTelegramPins: jest.fn().mockResolvedValue(undefined),
  };
  const ui = new TelegramTrackerUiService(
    { bot: { api } } as any,
    trackerService as any,
    {} as any,
  );
  return { api, trackerService, ui };
}

describe('QR pins', () => {
  it('awaits pickup only while pending', () => {
    expect(isAwaitingPickup(DeliveryStatus.PENDING)).toBe(true);
    expect(isAwaitingPickup(undefined)).toBe(true);
    expect(isAwaitingPickup(DeliveryStatus.IN_TRANSIT)).toBe(false);
    expect(isAwaitingPickup(DeliveryStatus.CANCELLED)).toBe(false);
  });

  it('pins a waiting code silently and remembers the pin', async () => {
    const t = setup();
    const tracker = makeTracker({ lastKnownStatus: DeliveryStatus.PENDING });
    await t.ui.pinQr('-100', tracker, 7);
    expect(t.api.pinChatMessage).toHaveBeenCalledWith('-100', 7, {
      disable_notification: true,
    });
    expect(t.trackerService.addTelegramPin).toHaveBeenCalledWith(
      String((tracker as any)._id),
      '-100',
      7,
    );
  });

  it('does not pin a code already picked up', async () => {
    const t = setup();
    await t.ui.pinQr(
      '-100',
      makeTracker({ lastKnownStatus: DeliveryStatus.IN_TRANSIT }),
      7,
    );
    expect(t.api.pinChatMessage).not.toHaveBeenCalled();
  });

  it('skips quietly when the bot may not pin', async () => {
    const t = setup();
    t.api.pinChatMessage.mockRejectedValueOnce(new Error('not enough rights'));
    await t.ui.pinQr(
      '-100',
      makeTracker({ lastKnownStatus: DeliveryStatus.PENDING }),
      7,
    );
    expect(t.trackerService.addTelegramPin).not.toHaveBeenCalled();
  });

  it('unpins only this chat and forgets the pins', async () => {
    const t = setup();
    const tracker = makeTracker({
      telegramPins: [
        { chatId: '-100', messageId: 7 },
        { chatId: '-100', messageId: 8 },
        { chatId: '-200', messageId: 9 },
      ],
    });
    await t.ui.unpinQrs(tracker, '-100');
    expect(t.api.unpinChatMessage.mock.calls).toEqual([
      ['-100', 7],
      ['-100', 8],
    ]);
    expect(t.trackerService.removeTelegramPins).toHaveBeenCalledWith(
      String((tracker as any)._id),
      '-100',
    );
  });

  it('does nothing without pins', async () => {
    const t = setup();
    await t.ui.unpinQrs(makeTracker(), '-100');
    expect(t.api.unpinChatMessage).not.toHaveBeenCalled();
    expect(t.trackerService.removeTelegramPins).not.toHaveBeenCalled();
  });
});

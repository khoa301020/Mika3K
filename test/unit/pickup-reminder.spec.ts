import { pickupReminderDays } from '../../src/features/delivery-tracker/delivery-tracker.cron';
import { DeliveryStatus } from '../../src/features/delivery-tracker/delivery-tracker.types';

const DAY = 24 * 60 * 60 * 1000;
const now = Date.UTC(2026, 11, 16, 12);
const doc = (over: Record<string, unknown> = {}) => ({
  createdAt: new Date(now - 1.5 * DAY),
  pickupRemindedDays: 0,
  pickupReminderMuted: false,
  ...over,
});

describe('pickupReminderDays', () => {
  it('fires once per whole day while awaiting pickup', () => {
    expect(pickupReminderDays(doc(), DeliveryStatus.PENDING, now)).toBe(1);
    expect(
      pickupReminderDays(
        doc({ pickupRemindedDays: 1 }),
        DeliveryStatus.PENDING,
        now,
      ),
    ).toBeNull();
    expect(
      pickupReminderDays(
        doc({ createdAt: new Date(now - 3.2 * DAY), pickupRemindedDays: 1 }),
        DeliveryStatus.PENDING,
        now,
      ),
    ).toBe(3);
  });
  it('waits for the first whole day', () => {
    expect(
      pickupReminderDays(
        doc({ createdAt: new Date(now - 0.9 * DAY) }),
        undefined,
        now,
      ),
    ).toBeNull();
  });
  it('stays quiet once picked up or muted', () => {
    expect(
      pickupReminderDays(doc(), DeliveryStatus.IN_TRANSIT, now),
    ).toBeNull();
    expect(
      pickupReminderDays(
        doc({ pickupReminderMuted: true }),
        DeliveryStatus.PENDING,
        now,
      ),
    ).toBeNull();
  });
});

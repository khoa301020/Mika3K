import { isRepeatRecord } from '../../src/features/delivery-tracker/delivery-tracker.cron';

const rec = (over: Record<string, unknown> = {}) => ({
  status: 'CB_PRE_TRANSPORT',
  description: 'Đang trên đường đến kho trung chuyển',
  timestamp: 1,
  location: null,
  ...over,
});

describe('isRepeatRecord', () => {
  it('treats the same event at a later time as a repeat', () => {
    expect(isRepeatRecord(rec(), rec({ timestamp: 2 }))).toBe(true);
  });
  it.each([
    ['status', { status: 'CB_PRE_SIGN' }],
    ['description', { description: 'Khác' }],
    ['location', { location: 'Hà Nội' }],
    ['reason', { reason: 'Không liên lạc được' }],
    ['photos', { photoUrls: ['https://x/y.jpg'] }],
  ])('notifies when %s differs', (_, over) => {
    expect(isRepeatRecord(rec(), rec({ timestamp: 2, ...over }))).toBe(false);
  });
});

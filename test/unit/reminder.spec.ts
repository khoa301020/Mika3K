import {
  formatVn,
  fromVn,
  nextOccurrence,
  parseWhen,
  splitWhen,
} from '../../src/features/reminder/reminder-time';
import { ReminderService } from '../../src/features/reminder/reminder.service';

// Wednesday 2026-12-09 14:00 Vietnam time.
const NOW = fromVn(2026, 11, 9, 14, 0);
const at = (s: string) => parseWhen(s, NOW)?.at;
const vn = (s: string) => {
  const d = at(s);
  return d ? formatVn(d) : null;
};

describe('parseWhen', () => {
  it('reads relative durations', () => {
    expect(at('10m')).toEqual(new Date(NOW.getTime() + 10 * 60_000));
    expect(at('2h')).toEqual(new Date(NOW.getTime() + 2 * 3600_000));
    expect(at('1h30m')).toEqual(new Date(NOW.getTime() + 90 * 60_000));
    expect(at('1d')).toEqual(new Date(NOW.getTime() + 86400_000));
    expect(at('15 phút')).toEqual(new Date(NOW.getTime() + 15 * 60_000));
    expect(at('2 tiếng')).toEqual(new Date(NOW.getTime() + 2 * 3600_000));
  });

  it('reads clock times, today or tomorrow', () => {
    expect(vn('20:30')).toBe('thứ 4, 09/12 20:30');
    expect(vn('20h30')).toBe('thứ 4, 09/12 20:30');
    expect(vn('9:00')).toBe('thứ 5, 10/12 09:00');
    expect(vn('8h tối')).toBe('thứ 4, 09/12 20:00');
    expect(vn('lúc 8h')).toBe('thứ 5, 10/12 08:00');
    expect(vn('3h chiều')).toBe('thứ 4, 09/12 15:00');
  });

  it('reads days', () => {
    expect(vn('mai 9h')).toBe('thứ 5, 10/12 09:00');
    expect(vn('ngày mai 9h sáng')).toBe('thứ 5, 10/12 09:00');
    expect(vn('mai')).toBe('thứ 5, 10/12 09:00');
    expect(vn('mốt 14h')).toBe('thứ 6, 11/12 14:00');
    expect(vn('thứ 6 8h')).toBe('thứ 6, 11/12 08:00');
    expect(vn('t2 9h')).toBe('thứ 2, 14/12 09:00');
    expect(vn('cn 10h')).toBe('CN, 13/12 10:00');
    expect(vn('chủ nhật 10h')).toBe('CN, 13/12 10:00');
    // Same weekday: today if still ahead, else next week.
    expect(vn('thứ 4 15h')).toBe('thứ 4, 09/12 15:00');
    expect(vn('thứ 4 10h')).toBe('thứ 4, 16/12 10:00');
    expect(vn('25/12 8h tối')).toBe('thứ 6, 25/12 20:00');
    expect(vn('1/1')).toBe('thứ 6, 01/01 09:00');
    expect(vn('hôm nay 18h')).toBe('thứ 4, 09/12 18:00');
  });

  it('reads repeats', () => {
    expect(parseWhen('hằng ngày 7h', NOW)).toEqual({
      at: fromVn(2026, 11, 10, 7),
      repeat: 'daily',
    });
    expect(parseWhen('mỗi tuần thứ 2 9h', NOW)?.repeat).toBe('weekly');
  });

  it('rejects nonsense and the past', () => {
    expect(at('đi chợ')).toBeUndefined();
    expect(at('mai đi chợ')).toBeUndefined();
    expect(at('25:00')).toBeUndefined();
    expect(at('hôm nay 9h')).toBeUndefined();
    expect(at('5x')).toBeUndefined();
    expect(at('')).toBeUndefined();
  });
});

describe('splitWhen', () => {
  it('takes the longest leading time', () => {
    const r = splitWhen('mai 9h sáng đi chợ', NOW);
    expect(r?.message).toBe('đi chợ');
    expect(formatVn(r!.when.at)).toBe('thứ 5, 10/12 09:00');
    expect(splitWhen('10m uống nước', NOW)?.message).toBe('uống nước');
    expect(splitWhen('thứ 6 20:30 họp team', NOW)?.message).toBe('họp team');
  });

  it('honours a | separator', () => {
    expect(splitWhen('mai 9h | 8h tối gọi mẹ', NOW)?.message).toBe(
      '8h tối gọi mẹ',
    );
  });

  it('needs a time and a message', () => {
    expect(splitWhen('đi chợ', NOW)).toBeNull();
    expect(splitWhen('mai', NOW)).toBeNull();
  });
});

describe('nextOccurrence', () => {
  it('skips past missed runs', () => {
    const start = fromVn(2026, 11, 1, 7);
    expect(nextOccurrence(start, 'daily', NOW)).toEqual(
      fromVn(2026, 11, 10, 7),
    );
    expect(nextOccurrence(start, 'weekly', NOW)).toEqual(
      fromVn(2026, 11, 15, 7),
    );
  });
});

describe('ReminderService.tick', () => {
  const setup = (docs: any[], send = jest.fn().mockResolvedValue({})) => {
    const model = {
      find: jest.fn(() => ({
        sort: () => ({ limit: () => ({ lean: () => Promise.resolve(docs) }) }),
      })),
      deleteOne: jest.fn().mockResolvedValue({}),
      updateOne: jest.fn().mockResolvedValue({}),
    };
    const client = {
      channels: { fetch: jest.fn().mockResolvedValue({ send }) },
      users: { fetch: jest.fn() },
    };
    const tgSend = jest.fn().mockResolvedValue({});
    const telegram = { bot: { api: { sendRichMessage: tgSend } } };
    const svc = new ReminderService(
      model as any,
      client as any,
      telegram as any,
    );
    return { svc, model, send, tgSend };
  };

  it('sends a one-off Discord reminder and deletes it', async () => {
    const { svc, model, send } = setup([
      {
        _id: 'a',
        platform: 'discord',
        userId: '42',
        channelId: 'c1',
        message: 'uống nước',
        at: NOW,
      },
    ]);
    await svc.tick(NOW);
    const payload = send.mock.calls[0][0];
    expect(payload.allowedMentions).toEqual({ users: ['42'] });
    expect(JSON.stringify(payload.components[0].toJSON())).toContain(
      '<@42> uống nước',
    );
    expect(model.deleteOne).toHaveBeenCalledWith({ _id: 'a' });
  });

  it('moves a repeating Telegram reminder to its next run', async () => {
    const { svc, model, tgSend } = setup([
      {
        _id: 'b',
        platform: 'telegram',
        userId: '7',
        userName: 'An',
        channelId: '-100',
        message: 'điểm danh <3',
        at: NOW,
        repeat: 'daily',
      },
    ]);
    await svc.tick(NOW);
    const [chat, { html: text }] = tgSend.mock.calls[0];
    expect(chat).toBe('-100');
    expect(text).toContain('<a href="tg://user?id=7">An</a>');
    expect(text).toContain('điểm danh &lt;3');
    expect(text).toContain('lần tới thứ 5, 10/12 14:00');
    expect(model.updateOne).toHaveBeenCalledWith(
      { _id: 'b' },
      { $set: { at: new Date(NOW.getTime() + 86400_000), failures: 0 } },
    );
  });

  it('retries failures, then drops the reminder', async () => {
    const doc = {
      _id: 'c',
      platform: 'telegram',
      userId: '7',
      message: 'x',
      at: NOW,
      failures: 0,
    };
    const { svc, model, tgSend } = setup([doc]);
    tgSend.mockRejectedValue(new Error('blocked'));
    await svc.tick(NOW);
    expect(model.updateOne).toHaveBeenCalledWith(
      { _id: 'c' },
      { $set: { failures: 1 } },
    );
    doc.failures = 2;
    await svc.tick(NOW);
    expect(model.deleteOne).toHaveBeenCalledWith({ _id: 'c' });
  });
});

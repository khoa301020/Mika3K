import { HoyolabCron } from '../../src/features/hoyolab/hoyolab.cron';
import {
  dailyRemindServers,
  serverOf,
} from '../../src/features/hoyolab/hoyolab-server';

describe('server of a game account', () => {
  it.each([
    ['os_asia', 'asia'],
    ['os_cht', 'asia'],
    ['os_usa', 'america'],
    ['os_euro', 'europe'],
    ['prod_official_asia', 'asia'],
    ['prod_official_cht', 'asia'],
    ['prod_official_usa', 'america'],
    ['prod_official_eur', 'europe'],
    ['prod_gf_jp', 'asia'],
    ['prod_gf_sg', 'asia'],
    ['prod_gf_us', 'america'],
    ['prod_gf_eu', 'europe'],
  ])('%s is %s', (region, server) => {
    expect(serverOf(region)).toBe(server);
  });
});

describe('daily-task reminder', () => {
  it('is due 3 h and 30 min before each reset, and never otherwise', () => {
    const due: Record<string, string[]> = {};
    for (let m = 0; m < 24 * 60; m += 30) {
      // VN time; fired a second late, like a real cron tick.
      const t = new Date(Date.parse('2026-12-24T00:00:01+07:00') + m * 60_000);
      const at = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      for (const s of dailyRemindServers(t)) (due[s] ??= []).push(at);
    }
    expect(due).toEqual({
      asia: ['00:00', '02:30'],
      europe: ['07:00', '09:30'],
      america: ['13:00', '15:30'],
    });
  });

  const account = (region: string, uid: string) => ({
    game: 'genshin',
    game_uid: uid,
    nickname: region,
    region,
  });
  const setup = () => {
    const service = {
      getAllUsers: jest.fn().mockResolvedValue([
        {
          userId: 'u1',
          hoyoUsers: [
            {
              cookieString: 'c',
              gameAccounts: [account('os_asia', '8'), account('os_usa', '6')],
            },
          ],
        },
      ]),
      getReminderSettings: () => ({ enabled: true, dailyTasks: true }),
      getNote: jest.fn().mockResolvedValue({
        data: { finished_task_num: 2, total_task_num: 4 },
      }),
    };
    const notifier = { send: jest.fn().mockResolvedValue(true) };
    const cron = new HoyolabCron(service as any, notifier as any);
    return { service, notifier, cron };
  };
  afterEach(() => jest.useRealTimers());
  const at = (time: string) =>
    jest.useFakeTimers({ now: new Date(time), advanceTimers: true });

  it('reads and reminds only the accounts of the due server', async () => {
    const { service, notifier, cron } = setup();
    at('2026-12-24T13:00:00+07:00');
    await cron.handleDailyTasksTick();
    expect(service.getNote.mock.calls.map(([a]) => a.game_uid)).toEqual(['6']);
    const card = notifier.send.mock.calls[0][2];
    expect(card.footer).toBe('Reset lúc 16:00 (server America), giờ VN');
  });

  it('does nothing when no server is due', async () => {
    const { service, cron } = setup();
    at('2026-12-24T21:00:00+07:00');
    await cron.handleDailyTasksTick();
    expect(service.getAllUsers).not.toHaveBeenCalled();
  });

  it('does not remind accounts that finished', async () => {
    const { service, notifier, cron } = setup();
    service.getNote.mockResolvedValue({
      data: {
        finished_task_num: 4,
        total_task_num: 4,
        is_extra_task_reward_received: true,
      },
    });
    at('2026-12-24T02:30:00+07:00');
    await cron.handleDailyTasksTick();
    expect(service.getNote).toHaveBeenCalledTimes(1);
    expect(notifier.send).not.toHaveBeenCalled();
  });
});

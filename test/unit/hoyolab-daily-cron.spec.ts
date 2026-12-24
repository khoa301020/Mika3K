import { Test } from '@nestjs/testing';
import { ScheduleModule, SchedulerRegistry } from '@nestjs/schedule';
import { HoyolabCron } from '../../src/features/hoyolab/hoyolab.cron';
import { HoyolabNotifier } from '../../src/features/hoyolab/hoyolab.notifier';
import { HoyolabService } from '../../src/features/hoyolab/hoyolab.service';

const user = {
  userId: 'u1',
  hoyoUsers: [
    {
      cookieString: 'c',
      gameAccounts: [{ game: 'genshin', game_uid: '8', nickname: 'L' }],
    },
  ],
};
const note = (done: number) => ({
  data: { finished_task_num: done, total_task_num: 4 },
});

describe('daily-task reminder', () => {
  const service = {
    getAllUsers: jest.fn().mockResolvedValue([user]),
    getReminderSettings: () => ({ enabled: true, dailyTasks: true }),
    getNote: jest.fn(),
  };
  const notifier = { send: jest.fn().mockResolvedValue(true) };

  it('is scheduled at 00:00 and 02:30 VN time', async () => {
    const mod = await Test.createTestingModule({
      imports: [ScheduleModule.forRoot()],
      providers: [
        HoyolabCron,
        { provide: HoyolabService, useValue: service },
        { provide: HoyolabNotifier, useValue: notifier },
      ],
    }).compile();
    const run = jest
      .spyOn(mod.get(HoyolabCron), 'handleDailyTasks')
      .mockResolvedValue();
    // The other jobs of this class must not run for real here.
    for (const job of [
      'handleDailySign',
      'handleReminders',
      'handleAutoRedeem',
    ] as const)
      jest.spyOn(mod.get(HoyolabCron), job).mockResolvedValue();
    await mod.init();
    const times: string[] = [];
    for (const job of mod.get(SchedulerRegistry).getCronJobs().values()) {
      const next = job.nextDate().setZone('Asia/Ho_Chi_Minh');
      run.mockClear();
      await job.fireOnTick();
      if (run.mock.calls.length) times.push(next.toFormat('HH:mm'));
    }
    await mod.close();
    expect(times.sort()).toEqual(['00:00', '02:30']);
  });

  it('reminds again only while the dailies are unfinished', async () => {
    const cron = new HoyolabCron(service as any, notifier as any);
    service.getNote.mockResolvedValueOnce(note(2));
    await cron.handleDailyTasks();
    expect(notifier.send).toHaveBeenCalledTimes(1);
    service.getNote.mockResolvedValueOnce({
      data: {
        finished_task_num: 4,
        total_task_num: 4,
        is_extra_task_reward_received: true,
      },
    });
    await cron.handleDailyTasks();
    expect(notifier.send).toHaveBeenCalledTimes(1);
  });
});

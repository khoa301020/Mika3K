import {
  buildDailyTaskReminder,
  buildRedeemSummary,
  classifyRedeemRetcode,
  dailyTaskStatus,
  formatRewards,
  isTransientRedeem,
  pendingCodes,
} from '../../src/features/hoyolab/hoyolab-messages';
import {
  progressBar,
  renderCardDiscord,
  renderCardTelegram,
} from '../../src/features/hoyolab/hoyolab-card';

describe('progressBar', () => {
  it('uses one cell per unit for small maxima', () => {
    expect(progressBar(4, 4)).toBe('▰▰▰▰');
    expect(progressBar(2, 4)).toBe('▰▰▱▱');
  });
  it('scales large maxima to 10 cells', () => {
    expect(progressBar(300, 500)).toBe('▰▰▰▰▰▰▱▱▱▱');
    expect(progressBar(191, 200)).toBe('▰▰▰▰▰▰▰▰▰▱');
    expect(progressBar(0, 0)).toBe('');
  });
});

describe('auto-redeem helpers', () => {
  it('skips codes already tried, case-insensitively', () => {
    const active = [{ code: 'AAA' }, { code: 'bbb' }, { code: 'CCC' }];
    expect(pendingCodes(active, ['aaa', 'BBB']).map((c) => c.code)).toEqual([
      'CCC',
    ]);
    expect(pendingCodes(active)).toHaveLength(3);
  });

  it('classifies retcodes and transient errors', () => {
    expect(classifyRedeemRetcode(0)).toBe('ok');
    expect(classifyRedeemRetcode(-2017)).toBe('used');
    expect(classifyRedeemRetcode(-2001)).toBe('expired');
    expect(classifyRedeemRetcode(-2003)).toBe('invalid');
    expect(classifyRedeemRetcode(-2011)).toBe('error');
    expect(isTransientRedeem(-2016)).toBe(true);
    expect(isTransientRedeem(-2017)).toBe(false);
  });

  it('formats rewards from both API styles', () => {
    expect(formatRewards('Primogem*60;Mora*10000')).toBe(
      'Primogem ×60, Mora ×10000',
    );
    expect(formatRewards('60 stellar jade')).toBe('60 stellar jade');
    expect(formatRewards(null)).toBe('');
  });

  it('only reports successes and real errors', () => {
    expect(
      buildRedeemSummary([
        {
          game: 'genshin',
          nickname: 'A',
          uid: '1',
          lines: [{ code: 'OLD', outcome: 'used' }],
        },
      ]),
    ).toBeNull();
    const card = buildRedeemSummary([
      {
        game: 'genshin',
        nickname: 'A',
        uid: '1',
        lines: [
          { code: 'NEW', outcome: 'ok', rewards: 'Primogem*60' },
          { code: 'OLD', outcome: 'expired' },
        ],
      },
      {
        game: 'hsr',
        nickname: 'A',
        uid: '2',
        lines: [{ code: 'X', outcome: 'error', message: 'Too many attempts' }],
      },
    ])!;
    expect(card.games.map((g) => g.game)).toEqual(['genshin', 'hsr']);
    expect(card.games[0].accounts[0].lines).toEqual([
      '✅ `NEW`\n-# Primogem ×60',
    ]);
  });
});

describe('daily tasks', () => {
  it('is null when done', () => {
    expect(
      dailyTaskStatus('genshin', {
        finished_task_num: 4,
        total_task_num: 4,
        is_extra_task_reward_received: true,
      }),
    ).toBeNull();
    expect(
      dailyTaskStatus('hsr', {
        current_train_score: 500,
        max_train_score: 500,
      }),
    ).toBeNull();
    expect(
      dailyTaskStatus('zzz', { vitality: { current: 400, max: 400 } }),
    ).toBeNull();
  });

  it('describes what is left, including the new daily_task shape', () => {
    expect(
      dailyTaskStatus('genshin', {
        daily_task: {
          finished_num: 4,
          total_num: 4,
          is_extra_task_reward_received: false,
        },
      }),
    ).toContain('Katheryne');
    expect(
      dailyTaskStatus('genshin', { finished_task_num: 2, total_task_num: 4 }),
    ).toBe('🎯 Nhiệm vụ ▰▰▱▱ **2/4**');
    expect(buildDailyTaskReminder([])).toBeNull();
  });
});

describe('card renderers', () => {
  const card = buildDailyTaskReminder([
    { game: 'genshin', nickname: 'A', uid: '1', status: 'x\n-# note' },
    { game: 'genshin', nickname: 'B', uid: '2', status: 'y' },
    { game: 'zzz', nickname: 'C', uid: '3', status: 'z' },
  ])!;

  it('Discord: one container per game, IsComponentsV2', () => {
    const p = renderCardDiscord(card);
    expect(p.components).toHaveLength(2);
    expect(p.flags).toBe(1 << 15);
    const json = JSON.stringify(p.components.map((c) => c.toJSON()));
    expect(json).toContain('Reset lúc 03:00');
  });

  it('Telegram: tree layout with italic notes', () => {
    const html = renderCardTelegram(card);
    expect(html).toContain('<b>A</b> · <code>1</code>');
    expect(html).toContain('└ x');
    expect(html).toContain('<i>note</i>');
    expect(html).not.toContain('-#');
  });
});

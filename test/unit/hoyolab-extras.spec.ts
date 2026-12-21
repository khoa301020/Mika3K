import {
  goEfficiency,
  hsrRating,
  hsrRelicScore,
  parseFribbelsScoring,
  TSub,
} from '../../src/features/hoyolab/hoyolab-relic-score';
import {
  endgameDue,
  IEndgameMode,
  timeLeft,
  weeklyItems,
  weeklyRich,
} from '../../src/features/hoyolab/hoyolab-extras.messages';
import {
  IRosterEntry,
  ROSTER_PAGE,
  rosterPage,
  rosterView,
} from '../../src/features/hoyolab/hoyolab-characters.view';

const FRIBBELS_AHA = `
const scoring = (): ScoringMetadata => ({
  stats: {
    [Stats.ATK]: 0,
    [Stats.ATK_P]: 0.5,
    [Stats.SPD]: 1,
    [Stats.CR]: 1,
    [Stats.CD]: 1,
  },
  parts: {
    [Parts.Body]: [
      Stats.CR,
      Stats.CD,
    ],
    [Parts.Feet]: [
      Stats.SPD,
    ],
    [Parts.PlanarSphere]: [],
    [Parts.LinkRope]: [],
  },
  presets: [],
})`;

describe('fribbels relic scoring', () => {
  const w = parseFribbelsScoring(FRIBBELS_AHA)!;

  it('parses weights and ideal main stats to HoYoLAB ids', () => {
    expect(w.stats[51]).toBe(1);
    expect(w.stats[33]).toBe(0.5);
    expect(w.parts[3]).toEqual([52, 53]);
    expect(w.parts[4]).toEqual([51]);
    expect(w.parts[5]).toEqual([]);
  });

  it('scores a head like fribbels', () => {
    const ahaOnly = parseFribbelsScoring(
      FRIBBELS_AHA.replace('[Stats.ATK_P]: 0.5', '[Stats.ATK_P]: 0'),
    )!;
    // SPD 2 + CD 16.8% over an ideal of 6×CD + SPD + CR rolls: 42%.
    const subs: TSub[] = [
      [31, '16', 1],
      [34, '19.9%', 4],
      [51, '2', 1],
      [53, '16.8%', 3],
    ];
    expect(hsrRelicScore(ahaOnly, 1, 27, subs)).toEqual({
      pct: 42,
      rating: 'A',
    });
  });

  it('marks a wrong body main stat with ?', () => {
    expect(hsrRelicScore(w, 3, 32, [[52, '3.2%', 1]]).rating).toBe('?');
    // A weighted main stat (ATK% 0.5) counts as acceptable, as in fribbels.
    expect(hsrRelicScore(w, 3, 33, [[52, '3.2%', 1]]).rating).not.toBe('?');
  });

  it('rates in 5% steps', () => {
    expect(hsrRating(0)).toBe('?');
    expect(hsrRating(48)).toBe('A+');
    expect(hsrRating(52)).toBe('S');
    expect(hsrRating(99)).toBe('WTF+');
  });

  it('returns null without a scoring block', () => {
    expect(parseFribbelsScoring('export const x = 1')).toBeNull();
  });
});

describe('genshin-optimizer efficiency', () => {
  it('sums value / max roll for filtered substats', () => {
    const subs: TSub[] = [
      [20, '3.9%', 1],
      [22, '15.5%', 2],
      [28, '23', 1],
    ];
    expect(goEfficiency(subs, [20, 22])).toBe(300);
    expect(goEfficiency(subs, [])).toBe(0);
  });
});

describe('weekly items', () => {
  it('shows a tick bar only for small counts', () => {
    const [boss] = weeklyItems('genshin', {
      remain_resin_discount_num: 1,
      resin_discount_num_limit: 3,
    });
    expect(boss[2]).toBe('▰▰▱ còn **1/3** lượt');
    const [universe] = weeklyItems('hsr', {
      current_rogue_score: 4000,
      max_rogue_score: 14000,
    });
    expect(universe[2]).toBe('**4,000/14,000**');
  });

  it('builds a rich table, or nothing when all done', () => {
    expect(
      weeklyRich('hsr', { weekly_cocoon_cnt: 3, weekly_cocoon_limit: 3 }),
    ).toContain('| ⚔️ Echo of War |');
    expect(weeklyRich('hsr', { weekly_cocoon_cnt: 0 })).toBeUndefined();
  });
});

describe('endgame reminder', () => {
  const now = 1_000_000;
  const mode = (p: Partial<IEndgameMode>): IEndgameMode => ({
    name: 'Abyss',
    emoji: '🌀',
    end: now + 86400,
    cur: 30,
    max: 36,
    untouched: false,
    ...p,
  });

  it('keeps modes ending within 3 days that are not maxed', () => {
    expect(
      endgameDue(
        [
          mode({}),
          mode({ cur: 36 }),
          mode({ end: now + 5 * 86400 }),
          mode({ end: now - 1 }),
          mode({ untouched: true, cur: 0 }),
        ],
        now,
      ),
    ).toHaveLength(2);
  });

  it('writes time left in words', () => {
    expect(timeLeft(now + 2 * 86400 + 5 * 3600, now)).toBe('còn 2 ngày 5 giờ');
    expect(timeLeft(now + 600, now)).toBe('còn 1 giờ');
    expect(timeLeft(now - 1, now)).toBe('đã kết thúc');
  });
});

describe('roster picker', () => {
  const roster: IRosterEntry[] = Array.from({ length: 60 }, (_, i) => ({
    id: String(i),
    name: `C${i}`,
    rarity: i % 2 ? 5 : 4,
    level: 90,
    cons: 0,
    element: i < 40 ? 'Pyro' : 'Cryo',
  }));

  it('pages at 10 and filters by element', () => {
    expect(rosterPage(roster, { page: 0 }).pages).toBe(6);
    expect(rosterPage(roster, { page: 9 }).page).toBe(5);
    const pyro = rosterPage(roster, { element: 'Pyro', page: 3 });
    expect(pyro.total).toBe(40);
    expect(pyro.items).toHaveLength(10);
    expect(rosterPage(roster, { page: 0 }).items).toHaveLength(ROSTER_PAGE);
  });

  it('never puts more than 25 options in a menu', () => {
    const json = JSON.stringify(
      rosterView('genshin', { nickname: 'x', uid: '1' }, roster).components.map(
        (c) => c.toJSON(),
      ),
    );
    const menus = [...json.matchAll(/"options":\[(.*?)\]/g)];
    for (const m of menus)
      expect((m[1].match(/"value"/g) ?? []).length).toBeLessThanOrEqual(25);
    expect(json).toContain('hoyoCharNext');
  });
});

describe('status and build value', () => {
  /* eslint-disable @typescript-eslint/no-require-imports */
  const X = require('../../src/features/hoyolab/hoyolab-extras.messages');
  const RS = require('../../src/features/hoyolab/hoyolab-relic-score');
  const V = require('../../src/features/hoyolab/hoyolab-characters.view');
  const S = require('../../src/features/hoyolab/hoyolab-status.service');

  it('lists what is left, or Done', () => {
    const modes = [{ name: 'A', emoji: '', end: 0, cur: 36, max: 36 }];
    expect(X.statusPending({ signed: true, note: {}, modes }, null, 0)).toEqual(
      [],
    );
    expect(
      X.statusPending(
        { signed: false, note: {}, modes: [{ ...modes[0], cur: 1 }] },
        'x',
        2,
      ),
    ).toEqual(['Điểm danh', 'Daily', 'Việc tuần', 'Endgame']);
    expect(X.statusOverviewLine('genshin', 'Ab', [])).toContain('✅ Done');
  });

  it('computes Genshin RV and CV over every substat', () => {
    expect(
      RS.buildValue('genshin', [
        [
          [20, '3.89%'],
          [22, '7.77%'],
        ],
      ]),
    ).toEqual({ rv: 200, cv: 15.6 });
  });

  it('counts RV only over the useful substats', () => {
    const subs = [
      [
        [20, '3.89%'],
        [3, '5.83%'],
      ],
    ];
    expect(RS.buildValue('genshin', subs, [20, 22]).rv).toBe(100);
    expect(RS.buildValue('genshin', subs).rv).toBe(200);
  });

  it('shows HSR rating instead of RV · CV, and sorts by it', () => {
    const a = {
      id: '1',
      name: 'a',
      rarity: 5,
      level: 80,
      cons: 0,
      element: 'x',
      rating: 'S',
      ratingPct: 55,
    };
    const b = { ...a, id: '2', rating: 'B', ratingPct: 30 };
    expect(V.rvcv(a)).toBe('S 55%');
    expect(V.rvcv({ ...a, rating: undefined, rv: 2980, cv: 260.4 })).toBe(
      '2980% · 260.4',
    );
    expect(V.sortRoster([b, a]).map((c: any) => c.id)).toEqual(['1', '2']);
  });

  it('groups dead-cookie remarks on one line', () => {
    expect(S.cookieInvalidNotice(['a', 'b'])[0]).toBe('⚠️ a, b');
  });
});

describe('request pacing', () => {
  /* eslint-disable @typescript-eslint/no-require-imports */
  const L = require('../../src/features/hoyolab/hoyolab-reminder.logic');
  const settings = { ...L.DEFAULT_REMINDER_SETTINGS };
  const now = 1_000_000;

  it('waits until stamina nears the threshold, within 25 min–3 h', () => {
    // 100/200 resin, full in 96000 s; threshold 190 → 86400 s → capped 3 h
    const far = {
      current_resin: 100,
      max_resin: 200,
      resin_recovery_time: '96000',
    };
    expect(L.nextCheckAt('genshin', far, settings, now)).toBe(now + 3 * 3600);
    // 185/200, full in 7200 s; threshold 190 → 2400 s − 10 min = 1800 s
    const near = {
      current_resin: 185,
      max_resin: 200,
      resin_recovery_time: '7200',
    };
    expect(L.nextCheckAt('genshin', near, settings, now)).toBe(now + 1800);
    // Already past the threshold: re-arm check later, not every tick
    const full = {
      current_resin: 200,
      max_resin: 200,
      resin_recovery_time: '0',
    };
    expect(L.nextCheckAt('genshin', full, settings, now)).toBe(now + 3 * 3600);
  });

  it('checks sooner for expeditions finishing', () => {
    const note = {
      current_resin: 0,
      max_resin: 200,
      resin_recovery_time: '96000',
      expeditions: [{ remained_time: '600' }, { remained_time: '3000' }],
    };
    expect(L.nextCheckAt('genshin', note, settings, now)).toBe(now + 2400);
  });

  it('backs off re-login of expired cookies', () => {
    const h = 3600_000;
    const at = new Date(0);
    expect(L.revalidateDue(at, undefined, h)).toBe(true);
    expect(L.revalidateDue(at, 0.5 * h, 1 * h)).toBe(true);
    expect(L.revalidateDue(at, 10 * h, 11 * h)).toBe(false);
    expect(L.revalidateDue(at, 10 * h, 12 * h)).toBe(true);
    expect(L.revalidateDue(at, 100 * h, 110 * h)).toBe(false);
    expect(L.revalidateDue(at, 100 * h, 124 * h)).toBe(true);
  });
});

describe('endgame stages', () => {
  /* eslint-disable @typescript-eslint/no-require-imports */
  const X = require('../../src/features/hoyolab/hoyolab-extras.messages');
  it('reaches 3d, 2d, 1d, 6h in turn', () => {
    const end = 1_000_000;
    expect(X.endgameStage(end, end - 4 * 86400)).toBe(-1);
    expect(X.endgameStage(end, end - 2.5 * 86400)).toBe(0);
    expect(X.endgameStage(end, end - 1.5 * 86400)).toBe(1);
    expect(X.endgameStage(end, end - 0.5 * 86400)).toBe(2);
    expect(X.endgameStage(end, end - 3 * 3600)).toBe(3);
    expect(X.endgameStage(end, end + 1)).toBe(-1);
  });
});

describe('endgame schedule', () => {
  /* eslint-disable @typescript-eslint/no-require-imports */
  const X = require('../../src/features/hoyolab/hoyolab-extras.messages');
  const d = 86400;
  const now = 10 * d;
  const mode = (left: number, cur = 1, max: number | null = 36) => ({
    name: 'A',
    emoji: '',
    end: now + left,
    cur,
    max,
  });
  it('waits for the next stage of an unfinished mode', () => {
    // 2 d 6 h left → next check at "1 day left", 1 d 6 h from now
    expect(X.endgameNextCheck([mode(2 * d + 6 * 3600)], now)).toBe(
      now + d + 6 * 3600,
    );
    // 1 d left exactly reached → next at 6 h left, 18 h from now
    expect(X.endgameNextCheck([mode(d)], now)).toBe(now + 18 * 3600);
    // 10 days left → at 3 days left
    expect(X.endgameNextCheck([mode(10 * d)], now)).toBe(now + 7 * d);
  });
  it('ignores maxed modes and falls back to a day', () => {
    expect(X.endgameNextCheck([mode(2 * d, 36)], now)).toBe(now + d);
    expect(X.endgameNextCheck([], now)).toBe(now + d);
  });
});

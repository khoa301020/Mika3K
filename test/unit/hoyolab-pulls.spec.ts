import {
  bannerFromLog,
  bannerLines,
  fiftyFifty,
  GI_STANDARD_5,
} from '../../src/features/hoyolab/hoyolab-pulls.service';

const log = (seq: Array<string | 3>) =>
  seq.map((x) =>
    x === 3 ? { name: 'Trash', rank_type: '3' } : { name: x, rank_type: '5' },
  );
const isUp = (it: { name: string }) => !GI_STANDARD_5.includes(it.name);

describe('bannerFromLog', () => {
  it('counts pity, 50/50 and guarantees in order', () => {
    // 3 pulls → Furina (win), 2 → Diluc (loss), 1 → Nahida (guarantee), 4 left
    const b = bannerFromLog(
      'x',
      90,
      log([3, 3, 'Furina', 3, 'Diluc', 'Nahida', 3, 3, 3, 3]),
      isUp,
    );
    expect(b.total).toBe(10);
    expect(b.pity).toBe(4);
    expect(b.guaranteed).toBe(false);
    expect(b.fiveStars).toEqual([
      { name: 'Furina', pulls: 3, up: true },
      { name: 'Diluc', pulls: 2, up: false },
      { name: 'Nahida', pulls: 1, up: null },
    ]);
    expect(fiftyFifty(b)).toEqual({ wins: 1, losses: 1 });
  });

  it('flags the guarantee after a loss', () => {
    const b = bannerFromLog('x', 90, log([3, 'Qiqi', 3]), isUp);
    expect(b.guaranteed).toBe(true);
    expect(bannerLines(b)).toContain('🎯 Bảo hiểm');
  });

  it('skips 50/50 on banners without one', () => {
    const b = bannerFromLog('x', 80, log(['Aquila Favonia']), null);
    expect(b.fiveStars[0].up).toBeNull();
    expect(bannerLines(b)).not.toContain('50/50');
  });
});

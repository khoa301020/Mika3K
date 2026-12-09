import {
  dueReminders,
  eventName,
  formatLead,
  parseRegions,
  lastDailyFireAt,
  reminderContent,
  reminderDiscordTexts,
  reminderTelegramHtml,
} from '../../src/features/blue-archive/ba-reminder.logic';

const H = 3600;
const D = 24 * H;
const t = (iso: string) => Date.parse(iso) / 1000;

// Global event 2026-11-24 02:00Z → 2026-12-08 02:00Z
const event = {
  event: 10844,
  start: t('2026-11-24T02:00:00Z'),
  end: t('2026-12-08T02:00:00Z'),
};
// Total Assault ending at reset (19:00Z)
const ta = {
  type: 'Raid',
  raid: 7,
  start: t('2026-12-01T02:00:00Z'),
  end: t('2026-12-08T19:00:00Z'),
};
const jfd = {
  type: 'TimeAttack',
  raid: 54,
  start: t('2026-11-30T19:00:00Z'),
  end: t('2026-12-07T19:00:00Z'),
};

const keysAt = (iso: string, region: any) =>
  dueReminders('Global', region, t(iso)).map((r) => r.key);

describe('BA reminder milestones', () => {
  it('event: 1 day and 2 hours before the end', () => {
    const region = { CurrentEvents: [event], CurrentRaid: [] };
    expect(keysAt('2026-12-07T01:59:00Z', region)).toEqual([]);
    expect(keysAt('2026-12-07T02:00:00Z', region)).toEqual([
      `Global:event:10844:${event.start}:${D}`,
    ]);
    expect(keysAt('2026-12-07T02:30:00Z', region)).toHaveLength(1); // grace
    expect(keysAt('2026-12-07T03:00:00Z', region)).toEqual([]); // stale
    expect(keysAt('2026-12-08T00:00:00Z', region)).toEqual([
      `Global:event:10844:${event.start}:${2 * H}`,
    ]);
    expect(keysAt('2026-12-08T02:00:00Z', region)).toEqual([]); // ended
  });

  it('stockpile raid: 2 days and 1 day before the end', () => {
    const region = { CurrentEvents: [], CurrentRaid: [ta] };
    expect(keysAt('2026-12-06T19:00:00Z', region)).toEqual([
      `Global:raidEnd:Raid-7:${ta.start}:${2 * D}`,
    ]);
    expect(keysAt('2026-12-07T19:10:00Z', region)).toEqual([
      `Global:raidEnd:Raid-7:${ta.start}:${D}`,
    ]);
    expect(keysAt('2026-12-07T12:00:00Z', region)).toEqual([]);
  });

  it('skips milestones before the item started', () => {
    const short = { ...ta, start: t('2026-12-07T00:00:00Z') };
    const region = { CurrentEvents: [], CurrentRaid: [short] };
    expect(keysAt('2026-12-06T19:00:00Z', region)).toEqual([]);
  });

  it('daily raid: every day 4h before reset (15:00Z), while active', () => {
    const region = { CurrentEvents: [], CurrentRaid: [jfd] };
    expect(keysAt('2026-11-30T15:00:00Z', region)).toEqual([]); // not started
    const day1 = keysAt('2026-12-01T15:05:00Z', region);
    expect(day1).toEqual([
      `Global:raidDaily:TimeAttack-54:${jfd.start}:${t('2026-12-01T15:00:00Z')}`,
    ]);
    expect(keysAt('2026-12-02T15:00:00Z', region)[0]).not.toBe(day1[0]);
    expect(keysAt('2026-12-01T17:00:00Z', region)).toEqual([]); // stale
    expect(keysAt('2026-12-07T15:00:00Z', region)).toHaveLength(1); // last day
    expect(keysAt('2026-12-08T15:00:00Z', region)).toEqual([]); // ended
  });

  it('lastDailyFireAt rolls over at 15:00 UTC', () => {
    expect(lastDailyFireAt('Jp', t('2026-12-01T14:59:00Z'))).toBe(
      t('2026-11-30T15:00:00Z'),
    );
    expect(lastDailyFireAt('Jp', t('2026-12-01T15:00:00Z'))).toBe(
      t('2026-12-01T15:00:00Z'),
    );
  });
});

describe('BA reminder text', () => {
  it('formats leads, names and servers', () => {
    expect(formatLead(D)).toBe('1 ngày');
    expect(formatLead(2 * H)).toBe('2 tiếng');
    expect(eventName(10844, { '844': 'Foo' })).toBe('[Rerun] Foo');
    expect(eventName(865, { '865': 'Bar' })).toBe('Bar');
    expect(eventName(1, {})).toBe('Event 1');
    const [r] = dueReminders(
      'Global',
      { CurrentEvents: [event], CurrentRaid: [] },
      t('2026-12-07T02:00:00Z'),
    );
    const c = reminderContent(r, 'A & B');
    expect(c.heading).toBe('⏰ Sự kiện sắp kết thúc · Global');
    expect(c.lead).toBe('Còn 1 ngày');
    expect(reminderDiscordTexts(c)[1]).toContain(`<t:${event.end}:R>`);
    const html = reminderTelegramHtml(c);
    expect(html).toContain('<b>A &amp; B</b>');
    expect(html).toContain(`<tg-time unix="${event.end}" format="r">`);
    expect(parseRegions('jp')).toEqual(['Jp']);
    expect(parseRegions(undefined)).toEqual(['Jp', 'Global']);
    expect(parseRegions('cn')).toEqual([]);
  });
});

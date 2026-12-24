import { BaCronService } from '../../src/features/blue-archive/ba.cron';
import { BaService } from '../../src/features/blue-archive/ba.service';
import {
  eventIdsOf,
  updateFields,
} from '../../src/features/blue-archive/ba-update.logic';

const STUDENTS = [
  { Id: 1, Name: 'Aru', PathName: 'aru', StarGrade: 3 },
  { Id: 2, Name: 'Mika', PathName: 'mika', StarGrade: 3 },
];
const config = (build: number, jp: number[], current: number[] = []): any => ({
  build,
  Regions: [
    {
      Name: 'Jp',
      Events: jp,
      CurrentEvents: current.map((event) => ({ event, start: 0, end: 1 })),
    },
    { Name: 'Global', Events: [801], CurrentEvents: [] },
  ],
});

/** BaService over in-memory state; a sync leaves `after` in the database. */
function makeService(state: any, before: number[], after = before) {
  const db = { state, ids: before };
  const service = new BaService({} as any, {} as any, {} as any);
  Object.assign(service, {
    syncState: {
      findById: () => ({ lean: async () => db.state }),
      updateOne: async (_: any, u: any) => {
        db.state = { ...db.state, ...u.$set };
      },
    },
    models: {
      Students: {
        distinct: async () => db.ids,
        find: (q: any) => ({
          lean: async () => STUDENTS.filter((s) => q.Id.$in.includes(s.Id)),
        }),
      },
    },
    syncAll: async () => {
      db.ids = after;
      return { Students: after.length };
    },
  });
  return { service, db };
}

describe('SchaleDB update: what is new', () => {
  it('collects event ids of every server, including unlisted current ones', () => {
    expect(eventIdsOf(config(1, [801, 802], [10801]))).toEqual([
      801, 802, 10801,
    ]);
  });

  it('reports new students and events against the stored ids', async () => {
    const { service, db } = makeService(
      { build: 1, studentIds: [1], eventIds: [801] },
      [1],
      [1, 2],
    );
    const r = await service.syncIfOutdated(config(2, [801, 802]));
    expect(r?.newStudents.map((s) => s.Id)).toEqual([2]);
    expect(r?.newEventIds).toEqual([802]);
    expect(db.state).toMatchObject({
      build: 2,
      studentIds: [1, 2],
      eventIds: [801, 802],
    });
  });

  it('still reports a student imported by a sync that was cut short', async () => {
    const { service } = makeService(
      { build: 1, studentIds: [1], eventIds: [801] },
      [1, 2],
    );
    const r = await service.syncIfOutdated(config(2, [801]));
    expect(r?.newStudents.map((s) => s.Id)).toEqual([2]);
  });

  it('records ids for state saved before they were tracked', async () => {
    const { service, db } = makeService({ build: 1 }, [1]);
    expect(await service.syncIfOutdated(config(1, [801]))).toBeNull();
    expect(db.state).toMatchObject({ studentIds: [1], eventIds: [801] });
  });

  it('old state and a new build: students from the database, no event flood', async () => {
    const { service } = makeService({ build: 1 }, [1], [1, 2]);
    const r = await service.syncIfOutdated(config(2, [801, 802]));
    expect(r?.newStudents.map((s) => s.Id)).toEqual([2]);
    expect(r?.newEventIds).toEqual([]);
  });

  it('first sync into an empty database reports nothing', async () => {
    const { service } = makeService(null, [], [1, 2]);
    const r = await service.syncIfOutdated(config(1, [801]));
    expect(r).toMatchObject({ newStudents: [], newEventIds: [] });
  });
});

describe('SchaleDB update: message', () => {
  const names = { '802': 'Ivan Kupala' };

  it('lists students and events, marks reruns', () => {
    expect(updateFields([STUDENTS[1]], [802, 10802], names)).toEqual([
      {
        name: 'Học sinh mới (1)',
        value: '- [Mika](https://schaledb.com/student/mika) ★★★',
      },
      {
        name: 'Sự kiện mới (2)',
        value: '- Ivan Kupala\n- [Rerun] Ivan Kupala',
      },
    ]);
  });

  it('caps long lists', () => {
    const ids = Array.from({ length: 20 }, (_, i) => 900 + i);
    const [field] = updateFields([], ids, {});
    expect(field.value.split('\n')).toHaveLength(16);
    expect(field.value).toContain('và 5 mục khác');
  });

  it.each([
    ['nothing new', [], [], 0],
    ['a new student', [STUDENTS[1]], [], 1],
    ['a new event', [], [802], 1],
  ])('%s', async (_label, newStudents, newEventIds, sends) => {
    const send = jest.fn();
    const cron = new BaCronService(
      {
        cacheCommonData: async () => ({}),
        syncIfOutdated: async () => ({
          build: 2,
          counts: {},
          newStudents,
          newEventIds,
        }),
      } as any,
      { user: null, channels: { cache: new Map([['c', { send }]]) } } as any,
      { findByType: async () => [{ channelId: 'c' }] } as any,
      {} as any,
      { get: async () => ({ EventName: names }) } as any,
    );
    await cron.checkSchaleDBUpdate();
    expect(send).toHaveBeenCalledTimes(sends);
  });
});

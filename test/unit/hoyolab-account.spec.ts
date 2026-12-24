import {
  HoyolabAccountTakenError,
  HoyolabService,
} from '../../src/features/hoyolab/hoyolab.service';
import {
  accountSelectRow,
  HoyolabAccountCommands,
} from '../../src/features/hoyolab/commands/hoyolab-account.commands';

const genshin = {
  game_biz: 'hk4e_global',
  game_uid: '800123456',
  nickname: 'Lumine',
} as any;
/** Same UID as the Genshin account, but another game. */
const hsr = {
  game_biz: 'hkrpg_global',
  game_uid: '800123456',
  nickname: 'Stelle',
} as any;

describe('hoyolab save: select account', () => {
  it('preselects nothing, so any single account can be submitted', () => {
    const [menu] = accountSelectRow('thulinh', [
      { ...genshin, level: 60 },
      { ...hsr, level: 10 },
    ]).toJSON().components as any[];
    expect(menu.options.map((o: any) => o.value)).toEqual([
      'hk4e_global:800123456',
      'hkrpg_global:800123456',
    ]);
    expect(menu.options.some((o: any) => o.default)).toBe(false);
  });

  const setup = (save: jest.Mock) => {
    const cache = {
      del: jest.fn().mockResolvedValue(undefined),
      get: jest.fn().mockResolvedValue({
        remark: 'thulinh',
        cookie: 'c',
        listAccounts: [genshin, hsr],
      }),
    };
    const cmd = new HoyolabAccountCommands(
      { saveCredentials: save } as any,
      {} as any,
      cache as any,
      {} as any,
      {} as any,
    );
    const interaction = {
      user: { id: 'u2' },
      values: ['hk4e_global:800123456'],
      deferReply: jest.fn().mockResolvedValue(undefined),
      editReply: jest.fn().mockResolvedValue(undefined),
    };
    return { cmd, interaction };
  };
  const reply = (i: { editReply: jest.Mock }) => {
    expect(i.editReply).toHaveBeenCalledTimes(1);
    return String(i.editReply.mock.calls[0][0].content);
  };

  it('reports a game account already linked by someone else', async () => {
    const { cmd, interaction } = setup(
      jest.fn().mockRejectedValue(new HoyolabAccountTakenError([genshin])),
    );
    await cmd.handleSelectAccount([interaction] as any);
    const text = reply(interaction);
    expect(text).toContain('Genshin Impact');
    expect(text).toContain('800123456');
    expect(text).not.toContain('Star Rail');
  });

  it('saves only the picked game when two games share a UID', async () => {
    const save = jest.fn().mockResolvedValue({ userId: 'u2' });
    const { cmd, interaction } = setup(save);
    await cmd.handleSelectAccount([interaction] as any);
    expect(save.mock.calls[0][3]).toEqual([genshin]);
  });

  it('reports other save errors', async () => {
    const { cmd, interaction } = setup(
      jest.fn().mockRejectedValue(new Error('boom')),
    );
    jest.spyOn((cmd as any).logger, 'error').mockImplementation(() => {});
    await cmd.handleSelectAccount([interaction] as any);
    expect(reply(interaction)).toBe('❌ Failed to save user.');
  });

  it('confirms a successful save', async () => {
    const { cmd, interaction } = setup(
      jest.fn().mockResolvedValue({ userId: 'u2' }),
    );
    await cmd.handleSelectAccount([interaction] as any);
    expect(reply(interaction)).toContain('✅ Saved user remark');
  });
});

describe('HoyolabService: who owns a game account', () => {
  const setup = (others: any[], indexes: any[] = []) => {
    const lean = (v: any) => ({ lean: () => Promise.resolve(v) });
    const model = {
      find: jest.fn((q: any) => lean(q.userId ? others : [])),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((d: any) => Promise.resolve(d)),
      collection: {
        indexes: jest.fn().mockResolvedValue(indexes),
        dropIndex: jest.fn().mockResolvedValue(undefined),
      },
    };
    const service = new HoyolabService(
      model as any,
      {} as any,
      {} as any,
      {} as any,
    );
    jest.spyOn((service as any).logger, 'log').mockImplementation(() => {});
    return { model, service };
  };
  // Another Discord user with the same login and remark, playing Genshin.
  const other = {
    userId: 'u1',
    hoyoUsers: [{ remark: 'thulinh', gameAccounts: [genshin] }],
  };

  beforeAll(() => {
    process.env.HOYOLAB_COOKIE_KEY ??= 'test-key';
  });

  it('lets two users share a login when they pick different games', async () => {
    const { model, service } = setup([other]);
    await service.saveCredentials('u2', 'thulinh', 'c', [{ ...hsr }]);
    expect(model.create).toHaveBeenCalledTimes(1);
  });

  it('refuses a game account of another user and saves nothing', async () => {
    const { model, service } = setup([other]);
    await expect(
      service.saveCredentials('u2', 'x', 'c', [{ ...genshin }, { ...hsr }]),
    ).rejects.toMatchObject({ accounts: [genshin] });
    expect(model.create).not.toHaveBeenCalled();
  });

  it('drops only the unique indexes left by v1', async () => {
    const { model, service } = setup(
      [],
      [
        { name: '_id_', key: { _id: 1 } },
        { name: 'r', key: { 'hoyoUsers.remark': 1 }, unique: true },
        {
          name: 'g',
          key: { 'hoyoUsers.gameAccounts.game_uid': 1 },
          unique: true,
        },
        { name: 'plain', key: { 'hoyoUsers.remark': -1 } },
        { name: 'other', key: { userId: 1 }, unique: true },
      ],
    );
    await service.onModuleInit();
    expect(model.collection.dropIndex.mock.calls).toEqual([['r'], ['g']]);
  });
});

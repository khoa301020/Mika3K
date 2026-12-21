import { HoyolabAccountCommands } from '../../src/features/hoyolab/commands/hoyolab-account.commands';

describe('hoyolab save: select account', () => {
  const setup = (save: jest.Mock) => {
    const cache = {
      del: jest.fn().mockResolvedValue(undefined),
      get: jest.fn().mockResolvedValue({
        remark: 'thulinh',
        cookie: 'c',
        listAccounts: [{ game_uid: '800123456' }],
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
      values: ['800123456'],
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
    const err = Object.assign(
      new Error(
        'E11000 duplicate key error collection: hoyolabs index: hoyoUsers.gameAccounts.game_uid_1 dup key: { hoyoUsers.gameAccounts.game_uid: "800123456" }',
      ),
      { code: 11000 },
    );
    const { cmd, interaction } = setup(jest.fn().mockRejectedValue(err));
    await cmd.handleSelectAccount([interaction] as any);
    const text = reply(interaction);
    expect(text).toContain('800123456');
    expect(text).toContain('đã được một người dùng Discord khác liên kết');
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

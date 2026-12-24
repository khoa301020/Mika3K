import { PermissionFlagsBits, PermissionsBitField } from 'discord.js';
import { AutoEmbedCommands } from '../../src/features/sns-embed/auto-embed.commands';
import { AutoEmbedSettingsService } from '../../src/features/sns-embed/auto-embed.settings';

const G = 'guild';

/** The service over an in-memory collection. */
const setup = () => {
  const docs = new Map<string, any>();
  const find = jest.fn(({ guildId }: any) => ({
    lean: () =>
      Promise.resolve([...docs.values()].filter((d) => d.guildId === guildId)),
  }));
  const updateOne = jest.fn(({ targetId }: any, { $set }: any) => {
    docs.set(targetId, $set);
    return Promise.resolve();
  });
  const service = new AutoEmbedSettingsService({ find, updateOne } as any);
  return { service, find };
};

const channel = (id: string, parentId?: string): any => ({
  id,
  guildId: G,
  parentId,
  isThread: () => Boolean(parentId),
  isDMBased: () => false,
});

describe('auto embed settings', () => {
  it('on by default, read from MongoDB once', async () => {
    const { service, find } = setup();
    expect(await service.isEnabled(channel('a'))).toBe(true);
    expect(await service.isEnabled(channel('b'))).toBe(true);
    expect(find).toHaveBeenCalledTimes(1);
  });

  it('one channel off: its threads too, other channels stay on', async () => {
    const { service } = setup();
    expect(await service.isEnabled(channel('a'))).toBe(true);
    await service.set(G, 'a', false);
    expect(await service.isEnabled(channel('a'))).toBe(false);
    expect(await service.isEnabled(channel('t', 'a'))).toBe(false);
    expect(await service.isEnabled(channel('b'))).toBe(true);
  });

  it('server off, one channel on: only that channel embeds', async () => {
    const { service } = setup();
    await service.set(G, G, false);
    await service.set(G, 'a', true);
    expect(await service.isEnabled(channel('a'))).toBe(true);
    expect(await service.isEnabled(channel('b'))).toBe(false);
  });

  it('stays on when MongoDB fails', async () => {
    const service = new AutoEmbedSettingsService({
      find: () => ({ lean: () => Promise.reject(new Error('down')) }),
    } as any);
    expect(await service.isEnabled(channel('a'))).toBe(true);
  });
});

describe('/autoembed', () => {
  const run = async (
    service: AutoEmbedSettingsService,
    dto: any,
    permission: bigint,
    ch = channel('a'),
  ) => {
    const editReply = jest.fn();
    await new AutoEmbedCommands(service).autoEmbed(
      [
        {
          guildId: G,
          channel: ch,
          memberPermissions: new PermissionsBitField(permission),
          deferReply: jest.fn(),
          editReply,
        },
      ] as any,
      dto,
    );
    return editReply.mock.calls[0][0] as string;
  };
  const { ManageChannels, ManageGuild, SendMessages } = PermissionFlagsBits;

  it('channel by default; in a thread, its parent channel', async () => {
    const { service } = setup();
    const out = await run(
      service,
      { action: 'off' },
      ManageChannels,
      channel('t', 'a'),
    );
    expect(out).toContain('<#a>: **🔕 tắt** (cài riêng)');
    expect(await service.isEnabled(channel('a'))).toBe(false);
    expect(await service.isEnabled(channel('b'))).toBe(true);
  });

  it('server scope needs Manage Server and lists channels that differ', async () => {
    const { service } = setup();
    await service.set(G, 'b', true);
    const dto = { action: 'off', scope: 'server' };
    expect(await run(service, dto, ManageChannels)).toContain('Manage Server');
    expect(await service.isEnabled(channel('a'))).toBe(true);
    const out = await run(service, dto, ManageGuild);
    expect(out).toContain('Cả server: **🔕 tắt**');
    expect(out).toContain('<#a>: **🔕 tắt** (theo server)');
    expect(out).toContain('Kênh khác đang ✅ bật: <#b>');
  });

  it('anyone may look, not change', async () => {
    const { service } = setup();
    expect(await run(service, { action: 'status' }, SendMessages)).toContain(
      'Cả server: **✅ bật**',
    );
    expect(await run(service, { action: 'off' }, SendMessages)).toContain(
      'Manage Channels',
    );
    expect(await service.isEnabled(channel('a'))).toBe(true);
  });
});

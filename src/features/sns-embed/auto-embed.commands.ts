import { Injectable } from '@nestjs/common';
import { MessageFlags, PermissionFlagsBits } from 'discord.js';
import type { SlashCommandContext } from 'necord';
import { Context, Options, SlashCommand, StringOption } from 'necord';
import { GUILD_ONLY } from '../../shared/utils/command-contexts.util';
import {
  AutoEmbedSettingsService,
  settingChannelId,
} from './auto-embed.settings';

export class AutoEmbedDto {
  @StringOption({
    name: 'action',
    description: 'Bật, tắt hoặc xem cài đặt tự động embed link',
    required: true,
    choices: [
      { name: 'Bật', value: 'on' },
      { name: 'Tắt', value: 'off' },
      { name: 'Xem cài đặt', value: 'status' },
    ],
  })
  action: 'on' | 'off' | 'status';

  @StringOption({
    name: 'scope',
    description: 'Áp dụng cho kênh này (mặc định) hay cả server',
    required: false,
    choices: [
      { name: 'Kênh này', value: 'channel' },
      { name: 'Cả server', value: 'server' },
    ],
  })
  scope?: 'channel' | 'server';
}

const label = (on: boolean) => (on ? '✅ bật' : '🔕 tắt');

/** What `/autoembed` answers: the server, this channel, and the exceptions. */
export function autoEmbedStatusText(
  settings: ReadonlyMap<string, boolean>,
  guildId: string,
  channelId: string,
): string {
  const server = settings.get(guildId) ?? true;
  const own = settings.get(channelId);
  const others = [...settings].filter(
    ([id, on]) => id !== guildId && id !== channelId && on !== server,
  );
  const lines = [
    `Cả server: **${label(server)}**`,
    `<#${channelId}>: **${label(own ?? server)}**${own === undefined ? ' (theo server)' : ' (cài riêng)'}`,
  ];
  if (others.length) {
    const shown = others.slice(0, 20).map(([id]) => `<#${id}>`);
    const more =
      others.length > 20 ? ` và ${others.length - 20} kênh khác` : '';
    lines.push(`Kênh khác đang ${label(!server)}: ${shown.join(', ')}${more}`);
  }
  return lines.join('\n');
}

/**
 * /autoembed: Manage Channels for the channel, Manage Server for the whole
 * server. "Fix embed" on a message still works where it is off.
 */
@Injectable()
export class AutoEmbedCommands {
  constructor(private readonly settings: AutoEmbedSettingsService) {}

  @SlashCommand({
    name: 'autoembed',
    contexts: GUILD_ONLY,
    description:
      'Bật/tắt tự động embed link mạng xã hội ở kênh này hoặc cả server',
  })
  async autoEmbed(
    @Context() [interaction]: SlashCommandContext,
    @Options() dto: AutoEmbedDto,
  ) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    const { guildId, channel } = interaction;
    if (!guildId || !channel) return;
    const channelId = settingChannelId(channel);
    const server = dto.scope === 'server';

    if (dto.action !== 'status') {
      const [permission, name] = server
        ? [PermissionFlagsBits.ManageGuild, 'Manage Server']
        : [PermissionFlagsBits.ManageChannels, 'Manage Channels'];
      if (!interaction.memberPermissions?.has(permission))
        return interaction.editReply(`❌ Cần quyền **${name}**.`);
      await this.settings.set(
        guildId,
        server ? guildId : channelId,
        dto.action === 'on',
      );
    }
    const text = autoEmbedStatusText(
      await this.settings.forGuild(guildId),
      guildId,
      channelId,
    );
    return interaction.editReply(
      dto.action === 'status' ? text : `Đã lưu.\n${text}`,
    );
  }
}

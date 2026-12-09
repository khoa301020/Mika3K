import { Injectable } from '@nestjs/common';
import { MessageFlags, PermissionFlagsBits } from 'discord.js';
import type { SlashCommandContext } from 'necord';
import { Context, Options, SlashCommand, StringOption } from 'necord';
import {
  NotifyChannelService,
  NotifyType,
} from '../../../shared/notify-channel';
import { GUILD_AND_DM } from '../../../shared/utils';
import { SteamFreeService } from '../steam-free.service';

export class SteamFreeDto {
  @StringOption({
    name: 'action',
    description: 'Bật hoặc tắt báo game Steam miễn phí ở kênh/DM này',
    required: true,
    choices: [
      { name: 'Bật', value: 'on' },
      { name: 'Tắt', value: 'off' },
    ],
  })
  action: 'on' | 'off';
}

/** /steam-free on|off: in a DM anyone; in a server, Manage Channels. */
@Injectable()
export class SteamFreeCommands {
  constructor(
    private readonly notify: NotifyChannelService,
    private readonly steamFree: SteamFreeService,
  ) {}

  @SlashCommand({
    name: 'steam-free',
    contexts: GUILD_AND_DM,
    description: 'Báo game Steam đang miễn phí (free-to-keep) ở kênh/DM này',
  })
  async toggle(
    @Context() [interaction]: SlashCommandContext,
    @Options() dto: SteamFreeDto,
  ) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    if (
      interaction.inGuild() &&
      !interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels)
    ) {
      return interaction.editReply('❌ Cần quyền **Manage Channels**.');
    }
    const channelId = interaction.channelId;
    if (dto.action === 'off') {
      await this.notify.disableChannel(channelId, NotifyType.STEAM_FREE);
      return interaction.editReply('🔕 Đã tắt báo game Steam miễn phí.');
    }
    const already = await this.notify.isChannelEnabled(
      channelId,
      NotifyType.STEAM_FREE,
    );
    await this.notify.enableChannel(
      interaction.guildId ?? '',
      channelId,
      NotifyType.STEAM_FREE,
    );
    await interaction.editReply(
      already
        ? '✅ Kênh này đã bật báo game Steam miễn phí từ trước.'
        : '✅ Đã bật báo game Steam miễn phí. Các game đang miễn phí sẽ được gửi ngay.',
    );
    if (already) return;
    for (const deal of await this.steamFree.active()) {
      await this.steamFree.sendDiscord(channelId, deal);
    }
  }
}

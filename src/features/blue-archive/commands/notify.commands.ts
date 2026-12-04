import { Injectable } from '@nestjs/common';
import { MessageFlags } from 'discord.js';
import type { SlashCommandContext, TextCommandContext } from 'necord';
import { Arguments, Context, Options, SlashCommand, TextCommand } from 'necord';
import {
  NotifyChannelService,
  NotifyType,
} from '../../../shared/notify-channel';
import { BaNotifyDto } from '../dto';
import { GUILD_ONLY } from '../../../shared/utils';

@Injectable()
export class NotifyCommands {
  constructor(private readonly notifyChannelService: NotifyChannelService) {}

  @SlashCommand({
    name: 'ba-notify',
    contexts: GUILD_ONLY,
    description: 'Toggle SchaleDB update notifications for this channel',
  })
  public async toggleNotify(
    @Context() [interaction]: SlashCommandContext,
    @Options() dto: BaNotifyDto,
  ) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    if (interaction.user.id !== process.env.OWNER_ID) {
      return interaction.editReply({
        content: '❌ Only the bot owner can use this command.',
      });
    }

    if (dto.action === 'on') {
      await this.notifyChannelService.enableChannel(
        interaction.guildId!,
        interaction.channelId,
        NotifyType.BA_SCHALEDB_UPDATE,
      );
      return interaction.editReply({
        content:
          '✅ SchaleDB update notifications **enabled** for this channel.',
      });
    } else {
      await this.notifyChannelService.disableChannel(
        interaction.channelId,
        NotifyType.BA_SCHALEDB_UPDATE,
      );
      return interaction.editReply({
        content:
          '✅ SchaleDB update notifications **disabled** for this channel.',
      });
    }
  }

  @TextCommand({
    name: 'banotify',
    aliases: ['bant'],
    description: 'Toggle Blue Archive update notifications for this channel',
  })
  async onBaNotifyText(
    @Context() [message]: TextCommandContext,
    @Arguments() args: string[],
  ) {
    if (message.author.id !== process.env.OWNER_ID) {
      return message.reply('❌ Only the bot owner can use this command');
    }

    const action = args[0] as 'add' | 'remove';
    if (!action || !['add', 'remove'].includes(action)) {
      return message.reply('❌ Usage: `banotify <add|remove>`');
    }

    if (action === 'add') {
      await this.notifyChannelService.enableChannel(
        message.guildId ?? '',
        message.channelId,
        NotifyType.BA_SCHALEDB_UPDATE,
      );
      return message.reply('✅ Notify channel added');
    } else {
      await this.notifyChannelService.disableChannel(
        message.channelId,
        NotifyType.BA_SCHALEDB_UPDATE,
      );
      return message.reply('✅ Notify channel removed');
    }
  }
}

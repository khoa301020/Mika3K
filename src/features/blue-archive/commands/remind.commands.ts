import { Injectable } from '@nestjs/common';
import { MessageFlags, PermissionFlagsBits } from 'discord.js';
import type { SlashCommandContext } from 'necord';
import { Context, Options, SlashCommand } from 'necord';
import { BaRemindDto } from '../dto';
import { BaReminderService, parseRegions } from '../ba-reminder.service';

@Injectable()
export class RemindCommands {
  constructor(private readonly reminders: BaReminderService) {}

  @SlashCommand({
    name: 'ba-remind',
    description:
      'Blue Archive reminders in this channel: event/raid ending, daily raid attempts',
  })
  public async remind(
    @Context() [interaction]: SlashCommandContext,
    @Options() dto: BaRemindDto,
  ) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    const chatId = interaction.channelId;
    if (!dto.action) {
      const regions = await this.reminders.getRegions('discord', chatId);
      return interaction.editReply(this.reminders.statusText(regions));
    }
    if (
      interaction.guildId &&
      !interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels)
    ) {
      return interaction.editReply(
        '🔒 Cần quyền **Manage Channels** để đổi cài đặt kênh này.',
      );
    }
    const now = await this.reminders.setRegions(
      'discord',
      chatId,
      parseRegions(dto.server),
      dto.action === 'on',
      interaction.guildId,
    );
    return interaction.editReply(this.reminders.statusText(now));
  }
}

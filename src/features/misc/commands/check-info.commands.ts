import { Injectable } from '@nestjs/common';
import { MessageFlags } from 'discord.js';
import type {
  SlashCommandContext,
  TextCommandContext,
  UserCommandContext,
} from 'necord';
import {
  Arguments,
  Context,
  Options,
  SlashCommand,
  TextCommand,
  UserCommand,
} from 'necord';
import { CheckInfoDto } from '../dto';
import { MiscEmbeds } from '../misc.embeds';
import { GUILD_ONLY } from '../../../shared/utils';
import { toV2 } from '../../../shared/components-v2';

@Injectable()
export class CheckInfoCommands {
  constructor(private readonly miscEmbeds: MiscEmbeds) {}

  @SlashCommand({
    name: 'check-info',
    description: 'Check user info',
    contexts: GUILD_ONLY,
  })
  async checkInfo(
    @Context() [interaction]: SlashCommandContext,
    @Options() dto: CheckInfoDto,
  ) {
    const targetUser = dto.user ?? interaction.user;
    const member = await interaction.guild?.members
      .fetch(targetUser.id)
      .catch(() => null);
    if (!member)
      return interaction.reply({
        content: '❌ Invalid user',
        flags: [MessageFlags.Ephemeral],
      });

    return interaction.reply(
      toV2({
        embeds: [this.miscEmbeds.userInfo(interaction.user, member)],
        flags: [MessageFlags.Ephemeral],
      }),
    );
  }

  @UserCommand({ name: 'Check user info', contexts: GUILD_ONLY })
  async checkInfoContext(@Context() [interaction]: UserCommandContext) {
    const member =
      interaction.guild?.members.cache.get(interaction.targetId) ??
      (await interaction.guild?.members
        .fetch(interaction.targetId)
        .catch(() => null));
    if (!member)
      return interaction.reply({
        content: '❌ User not found',
        flags: [MessageFlags.Ephemeral],
      });

    return interaction.reply(
      toV2({
        embeds: [this.miscEmbeds.userInfo(interaction.user, member)],
        flags: [MessageFlags.Ephemeral],
      }),
    );
  }

  @TextCommand({
    name: 'checkinfo',
    aliases: ['info', 'userinfo'],
    description: 'Check user info',
  })
  async onCheckInfoText(
    @Context() [message]: TextCommandContext,
    @Arguments() args: string[],
  ) {
    const mentionMatch = args[0]?.match(/^<@!?(\d+)>$/);
    const userId = mentionMatch ? mentionMatch[1] : message.author.id;

    if (!message.guild)
      return message.reply('❌ This command only works in a server.');

    const member = await message.guild.members.fetch(userId).catch(() => null);
    if (!member) return message.reply('❌ Invalid user');

    return message.reply(
      toV2({
        embeds: [this.miscEmbeds.userInfo(message.author, member)],
      }),
    );
  }
}

import { Injectable } from '@nestjs/common';
import {
  ApplicationCommand,
  ApplicationCommandOptionType,
  ApplicationCommandType,
  EmbedBuilder,
  MessageFlags,
} from 'discord.js';
import type { SlashCommandContext } from 'necord';
import { Context, SlashCommand } from 'necord';
import { GUILD_AND_DM } from '../../../shared/utils';
import { toV2 } from '../../../shared/components-v2';

@Injectable()
export class HelpCommands {
  @SlashCommand({
    name: 'help',
    description: 'List all available commands',
    contexts: GUILD_AND_DM,
  })
  public async help(@Context() [interaction]: SlashCommandContext) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    const commands = interaction.client.application?.commands.cache;
    if (!commands || commands.size === 0) {
      await interaction.client.application?.commands.fetch();
    }

    const allCommands = interaction.client.application?.commands.cache;
    if (!allCommands || allCommands.size === 0) {
      return interaction.editReply({ content: 'No commands found.' });
    }

    const sorted = [...allCommands.values()].sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    const slash = sorted
      .filter((cmd) => cmd.type === ApplicationCommandType.ChatInput)
      .map(describeSlash);
    const menus = sorted
      .filter((cmd) => cmd.type !== ApplicationCommandType.ChatInput)
      .map(
        (cmd) =>
          `\`${cmd.name}\` — ${cmd.type === ApplicationCommandType.Message ? 'message' : 'user'}`,
      );

    const commandList = [
      ...slash,
      ...(menus.length ? ['', '**Right-click menu** (Apps)', ...menus] : []),
    ].join('\n');

    const embed = new EmbedBuilder()
      .setColor(0x0099ff)
      .setTitle('📖 Available Commands')
      .setDescription(commandList.slice(0, 4096))
      .setTimestamp()
      .setFooter({
        text: `${interaction.client.user?.displayName || 'Mika3K'} • ${slash.length} commands`,
        iconURL: interaction.client.user?.displayAvatarURL(),
      });

    return interaction.editReply(toV2({ embeds: [embed] }));
  }
}

/** `/name — description`, plus its subcommands when it has any. */
function describeSlash(cmd: ApplicationCommand): string {
  const subs = cmd.options.flatMap((opt) => {
    if (opt.type === ApplicationCommandOptionType.Subcommand) return [opt.name];
    if (opt.type === ApplicationCommandOptionType.SubcommandGroup)
      return (opt.options ?? []).map((sub) => `${opt.name} ${sub.name}`);
    return [];
  });
  const line = `\`/${cmd.name}\` — ${cmd.description}`;
  return subs.length ? `${line}\n-# ${subs.join(' · ')}` : line;
}

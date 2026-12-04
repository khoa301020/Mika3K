import { Injectable } from '@nestjs/common';
import { MessageFlags } from 'discord.js';
import type { SlashCommandContext, TextCommandContext } from 'necord';
import { Arguments, Context, Options, SlashCommand, TextCommand } from 'necord';
import { MathDto } from '../dto';
import { MiscEmbeds } from '../misc.embeds';
import { MiscService } from '../misc.service';
import { GUILD_AND_DM } from '../../../shared/utils';
import { toV2 } from '../../../shared/components-v2';

@Injectable()
export class MathCommands {
  constructor(
    private readonly miscService: MiscService,
    private readonly miscEmbeds: MiscEmbeds,
  ) {}

  @SlashCommand({
    name: 'math',
    description: 'Calculate a math expression',
    contexts: GUILD_AND_DM,
  })
  async math(
    @Context() [interaction]: SlashCommandContext,
    @Options() dto: MathDto,
  ) {
    const result = await this.miscService.calculateMath(dto.expression);
    if (result === null) {
      return interaction.reply({
        content: '❌ Invalid expression',
        flags: [MessageFlags.Ephemeral],
      });
    }
    return interaction.reply(
      toV2({
        embeds: [this.miscEmbeds.math(dto.expression, result.toString())],
        flags: [MessageFlags.Ephemeral],
      }),
    );
  }

  @TextCommand({
    name: 'math',
    aliases: ['m'],
    description: 'Math calculate',
  })
  async onMathText(
    @Context() [message]: TextCommandContext,
    @Arguments() args: string[],
  ) {
    const expression = args.join(' ').trim();
    if (!expression) return;

    try {
      const result = await this.miscService.calculateMath(expression);
      if (result === null) return message.reply('❌ Invalid expression');

      return message.reply(
        toV2({
          embeds: [this.miscEmbeds.math(expression, result.toString())],
        }),
      );
    } catch {
      return message.reply('❌ Invalid expression');
    }
  }
}

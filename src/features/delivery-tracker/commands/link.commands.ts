import { Injectable, Logger } from '@nestjs/common';
import { MessageFlags } from 'discord.js';
import type { SlashCommandContext } from 'necord';
import { Context, Options, Subcommand } from 'necord';
import { LinkDto } from '../dto';
import { AccountLinkService } from '../linking/account-link.service';
import { DeliveryCommandDecorator } from './decorators';

/** Link this Discord account to a Telegram account (code from /link on Telegram). */
@Injectable()
@DeliveryCommandDecorator()
export class LinkCommands {
  private readonly logger = new Logger(LinkCommands.name);

  constructor(private readonly links: AccountLinkService) {}

  @Subcommand({
    name: 'link',
    description: 'Link your Telegram account (send /link to the Telegram bot)',
  })
  async link(
    @Context() [interaction]: SlashCommandContext,
    @Options() dto: LinkDto,
  ) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    try {
      const telegramId = await this.links.redeemLinkCode(
        dto.code,
        interaction.user.id,
      );
      await interaction.editReply(
        telegramId
          ? '✅ Telegram account linked. Use `notify` in `/delivery track` to get updates there; both bots now see your trackers.'
          : '❌ Invalid or expired code. Send /link to the Telegram bot to get a new one (valid 10 minutes).',
      );
    } catch (error) {
      this.logger.error('Error in /delivery link:', error);
      await interaction.editReply('❌ An error occurred.');
    }
  }

  @Subcommand({
    name: 'unlink',
    description: 'Unlink your Telegram account',
  })
  async unlink(@Context() [interaction]: SlashCommandContext) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    const removed = await this.links.unlinkDiscord(interaction.user.id);
    await interaction.editReply(
      removed
        ? '✅ Telegram account unlinked. Existing notification targets stay until you untrack.'
        : 'ℹ️ No Telegram account is linked.',
    );
  }
}

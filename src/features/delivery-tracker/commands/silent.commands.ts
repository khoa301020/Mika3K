import { Injectable, Logger } from '@nestjs/common';
import { MessageFlags, PermissionFlagsBits } from 'discord.js';
import type { SlashCommandContext } from 'necord';
import { Context, Options, Subcommand } from 'necord';
import { SilentDto } from '../dto';
import {
  discordQuietKey,
  QUIET_NIGHT_HOURS,
  QuietSettings,
  TelegramNotifySettingsService,
} from '../telegram/telegram-notify-settings.service';
import { DeliveryCommandDecorator } from './decorators';

/**
 * Silent (no ping) tracking updates, per destination: this channel, or your
 * DMs when used in DMs or with `dm: true`.
 */
@Injectable()
@DeliveryCommandDecorator()
export class SilentCommands {
  private readonly logger = new Logger(SilentCommands.name);

  constructor(private readonly quiet: TelegramNotifySettingsService) {}

  @Subcommand({
    name: 'silent',
    description: 'Silence in-transit and/or night tracking updates',
  })
  async silent(
    @Context() [interaction]: SlashCommandContext,
    @Options() dto: SilentDto,
  ) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    try {
      const forDm = dto.dm || !interaction.inGuild();
      const key = forDm
        ? discordQuietKey.dm(interaction.user.id)
        : discordQuietKey.channel(interaction.channelId);

      const patch: Partial<QuietSettings> = {};
      if (dto.transit !== undefined && dto.transit !== null)
        patch.quietTransit = dto.transit;
      if (dto.night !== undefined && dto.night !== null)
        patch.quietNight = dto.night;
      const changing = Object.keys(patch).length > 0;

      if (
        changing &&
        !forDm &&
        !interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels)
      ) {
        await interaction.editReply(
          '🔒 You need **Manage Channels** to change this channel. Use `dm: true` for your own DMs.',
        );
        return;
      }

      const settings = changing
        ? await this.quiet.set(key, patch)
        : await this.quiet.get(key);
      const where = forDm ? 'your DMs' : `<#${interaction.channelId}>`;
      await interaction.editReply(silentPanelText(settings, where, changing));
    } catch (error) {
      this.logger.error('Error in /delivery silent:', error);
      await interaction.editReply('❌ An error occurred.');
    }
  }
}

/** Reply of `/delivery silent`. */
export function silentPanelText(
  settings: QuietSettings,
  where: string,
  changing = false,
): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const night = `${pad(QUIET_NIGHT_HOURS.start)}:00–${pad(QUIET_NIGHT_HOURS.end)}:00`;
  return [
    `${changing ? '✅ Saved. ' : ''}Tracking updates in ${where}:`,
    `${settings.quietTransit ? '🔕' : '🔔'} In transit: **${settings.quietTransit ? 'silent' : 'ping'}** (out for delivery, delivered, failed, returned always ping)`,
    `${settings.quietNight ? '🌙' : '☀️'} Night ${night} (Vietnam time): **${settings.quietNight ? 'everything silent' : 'normal'}**`,
    '-# Silent messages still arrive, they just do not ping.',
  ].join('\n');
}

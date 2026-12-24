import { Injectable, Logger } from '@nestjs/common';
import { Context, MessageCommand, On } from 'necord';
import type { ContextOf, MessageCommandContext } from 'necord';
import { ChannelType, MessageFlags } from 'discord.js';
import { GUILD_AND_DM } from '../../shared/utils/command-contexts.util';
import { SnsEmbedConstants } from './sns-embed.constants';
import { allowsNsfw } from './sns-embed.nsfw';
import { AutoEmbedSettingsService } from './auto-embed.settings';
import { SnsEmbedService } from './sns-embed.service';
import { findSnsLinks } from './providers';

@Injectable()
export class SnsEmbedEvents {
  private readonly logger = new Logger(SnsEmbedEvents.name);

  constructor(
    private readonly snsService: SnsEmbedService,
    private readonly autoEmbed: AutoEmbedSettingsService,
  ) {}

  @On('messageCreate')
  public async onSnsMessage(@Context() [message]: ContextOf<'messageCreate'>) {
    // Never embed bot/webhook/app output (ours or another embed bot's):
    // two embed bots answering each other would loop forever.
    if (
      message.author.bot ||
      message.author.system ||
      message.webhookId ||
      message.applicationId ||
      message.interactionMetadata
    )
      return;
    const type = message.channel.type;
    if (
      type !== ChannelType.GuildText &&
      type !== ChannelType.PublicThread &&
      type !== ChannelType.PrivateThread
    )
      return;

    const links = findSnsLinks(message.content).slice(
      0,
      SnsEmbedConstants.MAX_LINKS_PER_MESSAGE,
    );
    if (!links.length) return;
    if (!(await this.autoEmbed.isEnabled(message.channel))) return;

    try {
      if ('sendTyping' in message.channel)
        await message.channel.sendTyping().catch(() => {});
      let suppressed = false;
      let resolved = 0;
      for (const link of links) {
        const data = await this.snsService.resolve(link);
        if (!data) continue;
        resolved++;
        if (data.skip) continue; // loaded, but not worth a card
        // The source message is never deleted. Its own link preview is hidden
        // only once our card is actually posted; on any failure it stays.
        const sent = await message
          .reply(
            await this.snsService.buildReply(data, {
              premiumTier: message.guild?.premiumTier,
              nsfwAllowed: allowsNsfw(message.channel),
            }),
          )
          .catch((err) => {
            this.logger.warn(`SNS reply failed: ${err?.message ?? err}`);
            return null;
          });
        if (sent && !suppressed) {
          await message.suppressEmbeds(true).catch(() => {});
          suppressed = true;
        }
      }
      // Nothing could be loaded: a ❌ reaction instead of a reply.
      if (!resolved)
        await message.react(SnsEmbedConstants.FAILED_REACTION).catch(() => {});
    } catch (err) {
      this.logger.error('SNS embed error', err);
    }
  }

  /** Right-click a message → Apps → Fix embed: same card, on demand. */
  @MessageCommand({ name: 'Fix embed', contexts: GUILD_AND_DM })
  public async onFixEmbed(@Context() [interaction]: MessageCommandContext) {
    const [link] = findSnsLinks(interaction.targetMessage.content);
    if (!link) {
      return interaction.reply({
        content:
          '❌ No supported link (Twitter/X, TikTok, Reddit, Bluesky, Bilibili, Threads, HoYoLAB, Facebook, Instagram) in this message.',
        flags: MessageFlags.Ephemeral,
      });
    }
    await interaction.deferReply();
    const data = await this.snsService.resolve(link);
    if (!data) {
      return interaction.editReply({
        content: `❌ Could not load that ${link.provider.name} post.`,
      });
    }
    const reply = await this.snsService.buildReply(data, {
      premiumTier: interaction.guild?.premiumTier,
      nsfwAllowed: allowsNsfw(interaction.channel),
    });
    return interaction.editReply({
      components: reply.components,
      files: reply.files,
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { parse: [] },
    });
  }
}

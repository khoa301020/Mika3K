import { Injectable, Logger } from '@nestjs/common';
import { Context, On } from 'necord';
import type { ContextOf } from 'necord';
import { ChannelType, EmbedBuilder, MessageFlags, User } from 'discord.js';
import { embedToContainer, TextBudget } from '../../shared/components-v2';
import { NHentaiService, INHentai } from './nhentai.service';
import { NotifyChannelService, NotifyType } from '../../shared/notify-channel';

const tagNames = (data: INHentai, type: string): string =>
  data.tags
    ?.filter((tag) => tag.type === type)
    .map((tag) => tag.name)
    .join(', ')
    .slice(0, 1024) || 'none';

export const NHentaiEmbed = (
  data: INHentai,
  author: User,
  page?: number,
  totalPages?: number,
): EmbedBuilder => {
  const embed = new EmbedBuilder()
    .setColor(0xed2553)
    .setAuthor({
      name: 'nHentai',
      iconURL:
        'https://cdn.discordapp.com/app-icons/1182582420366835773/0c8de65e94b2aee08e3328ce78cfba15.png?size=256',
    })
    .setTitle(
      (
        data.title.pretty ||
        data.title.english ||
        data.title.japanese ||
        `#${data.id}`
      ).slice(0, 256),
    )
    .setURL(`https://nhentai.net/g/${data.id}`)
    .setThumbnail(data.coverUrl)
    .setFooter({
      text: `${author.username}${page && totalPages ? ` | Page ${page}/${totalPages}` : ''}`,
      iconURL: author.displayAvatarURL(),
    });

  if (data.tags) {
    embed.addFields(
      { name: 'Tags', value: tagNames(data, 'tag') },
      { name: 'Parodies', value: tagNames(data, 'parody'), inline: true },
      { name: 'Characters', value: tagNames(data, 'character'), inline: true },
      { name: 'Artists', value: tagNames(data, 'artist'), inline: true },
    );
  }
  embed.addFields(
    { name: 'Code', value: data.id.toString(), inline: true },
    { name: 'Pages', value: data.num_pages.toString(), inline: true },
    { name: 'Favorites', value: data.num_favorites.toString(), inline: true },
  );
  if (data.tags) {
    embed.addFields({
      name: 'Languages',
      value: tagNames(data, 'language'),
      inline: true,
    });
  }
  if (data.upload_date) embed.setTimestamp(data.upload_date * 1000);
  return embed;
};

/**
 * Single-gallery message body as a components-v2 card. Multi-gallery replies
 * stay as embeds: ten v2 cards would exceed the 40-component and 4000-char
 * per-message limits.
 */
export const NHentaiCard = (data: INHentai, author: User) => ({
  components: [
    embedToContainer(NHentaiEmbed(data, author), { budget: new TextBudget() }),
  ],
  flags: MessageFlags.IsComponentsV2 as const,
});

@Injectable()
export class NHentaiEvents {
  private readonly logger = new Logger(NHentaiEvents.name);

  constructor(
    private readonly nhentaiService: NHentaiService,
    private readonly notifyChannelService: NotifyChannelService,
  ) {}

  @On('messageCreate')
  public async onMessageCreate(
    @Context() [message]: ContextOf<'messageCreate'>,
  ) {
    if (message.author.bot) return;
    if (message.channel.type !== ChannelType.GuildText) return;
    if (!message.channel.nsfw) return;

    // Only auto-view in channels that have been explicitly enabled
    const isEnabled = await this.notifyChannelService.isChannelEnabled(
      message.channelId,
      NotifyType.NHENTAI_AUTOVIEW,
    );
    if (!isEnabled) return;
    if (
      process.env.BOT_PREFIX &&
      message.content.startsWith(process.env.BOT_PREFIX)
    )
      return;

    let codes: Array<string> | null = message.content
      .replace(/<a?:.+?:\d+>/g, '') // remove emojis
      .replace(/<@!?\d+>/g, '') // remove mentions
      .replace(/https?:\/\/\S+/g, '') // remove links
      .match(/(?<!\d)\d{6}(?!\d)/g);

    if (!codes || codes.length === 0) return;

    codes = [...new Set(codes)].slice(0, 3); // limit to 3 embeds per message (CommonConstants.EMBED_LIMIT_PER_MESSAGE was typically 3)

    const results: Array<INHentai> = [];
    try {
      if ('sendTyping' in message.channel) await message.channel.sendTyping();

      for (const code of codes) {
        const data = await this.nhentaiService.getGallery(code);
        if (data) results.push(data);
        await new Promise((resolve) => setTimeout(resolve, 3333));
      }
    } catch (err: any) {
      this.logger.error('Failed to autoview nHentai codes', err);
      await message.react('❌').catch(() => {});
      return;
    }

    if (results.length === 0) {
      await message.react('❌').catch(() => {});
      return;
    }

    const body =
      results.length === 1
        ? NHentaiCard(results[0], message.author)
        : { embeds: results.map((r) => NHentaiEmbed(r, message.author)) };

    await message
      .reply({
        ...body,
        allowedMentions: { repliedUser: false },
      })
      .catch((err) => this.logger.error('Could not send nHentai embeds', err));
  }
}

import { EmbedBuilder, User } from 'discord.js';
import { toV2 } from '../../../shared/components-v2';
import { INHentai } from '../nhentai.service';
import { toNHentaiView } from '../nhentai.view';

const ICON_URL =
  'https://cdn.discordapp.com/app-icons/1182582420366835773/0c8de65e94b2aee08e3328ce78cfba15.png?size=256';
const field = (s: string) => s.slice(0, 1024);

export const NHentaiEmbed = (
  data: INHentai,
  author: User,
  page?: number,
  totalPages?: number,
): EmbedBuilder => {
  const view = toNHentaiView(data);
  const byKey = Object.fromEntries(view.tagFields.map((f) => [f.key, f]));
  const embed = new EmbedBuilder()
    .setColor(0xed2553)
    .setAuthor({ name: 'nHentai', iconURL: ICON_URL })
    .setTitle(view.title.slice(0, 256))
    .setURL(view.url)
    .setThumbnail(view.coverUrl)
    .setFooter({
      text: `${author.username}${page && totalPages ? ` | Page ${page}/${totalPages}` : ''}`,
      iconURL: author.displayAvatarURL(),
    });

  if (view.tagFields.length) {
    embed.addFields(
      { name: 'Tags', value: field(byKey.tag.value) },
      ...(['parody', 'character', 'artist'] as const).map((k) => ({
        name: byKey[k].label,
        value: field(byKey[k].value),
        inline: true,
      })),
    );
  }
  embed.addFields(
    { name: 'Code', value: String(view.id), inline: true },
    { name: 'Pages', value: String(view.pages), inline: true },
    { name: 'Favorites', value: String(view.favorites), inline: true },
  );
  if (byKey.language) {
    embed.addFields({
      name: 'Languages',
      value: field(byKey.language.value),
      inline: true,
    });
  }
  if (view.uploadedAt) embed.setTimestamp(view.uploadedAt);
  return embed;
};

/** Message body for one gallery, as a components-v2 card. */
export const NHentaiMessage = (data: INHentai, author: User) =>
  toV2({ embeds: [NHentaiEmbed(data, author)] });

import { APIEmbed, Client, TextDisplayBuilder } from 'discord.js';
import {
  embedToContainer,
  MEDIA_GALLERY_MAX_ITEMS,
  TextBudget,
  V2TopLevelComponent,
} from '../../shared/components-v2';
import { IFxEmbed } from './types';
import { SnsEmbedConstants } from './sns-embed.constants';

/** At most 4 galleries of 10 items keeps the message well under 40 components. */
const MAX_MEDIA_ITEMS = MEDIA_GALLERY_MAX_ITEMS * 4;

export interface FxSnsMessageOptions {
  /** File names of uploaded attachments (videos), shown in the gallery. */
  attachmentNames?: string[];
  /** Warning shown above the card (e.g. videos skipped for size). */
  warning?: string;
}

/**
 * Builds a components-v2 card for a tweet/TikTok/profile: one container
 * with author, title, text and fields, plus every photo and uploaded video
 * in media galleries (instead of one embed per image).
 */
export const FxSnsMessage = (
  snsEmbedData: IFxEmbed,
  client?: Client,
  { attachmentNames = [], warning }: FxSnsMessageOptions = {},
): V2TopLevelComponent[] => {
  const embed: APIEmbed = {
    color: snsEmbedData.themeColor,
    url: snsEmbedData.url,
    author: {
      name: snsEmbedData.author.name.slice(
        0,
        SnsEmbedConstants.EMBED_AUTHOR_NAME_LIMIT,
      ),
      url: snsEmbedData.author.url,
    },
    thumbnail: snsEmbedData.thumbnail
      ? { url: snsEmbedData.thumbnail }
      : undefined,
    title: snsEmbedData.title.slice(0, SnsEmbedConstants.EMBED_TITLE_LIMIT),
    description: snsEmbedData.description.slice(
      0,
      SnsEmbedConstants.EMBED_DESCRIPTION_LIMIT,
    ),
    timestamp: new Date().toISOString(),
    footer: {
      text: `${client?.user?.displayName || 'Mika3K'}・${snsEmbedData.source}`,
    },
    fields:
      snsEmbedData.fields?.map((field) => ({
        name: field.name.slice(0, SnsEmbedConstants.EMBED_FIELD_NAME_LIMIT),
        value: field.value.slice(0, SnsEmbedConstants.EMBED_FIELD_VALUE_LIMIT),
        inline: field.inline,
      })) || [],
  };

  const media = [
    ...attachmentNames.map((name) => `attachment://${name}`),
    ...(snsEmbedData.images ?? []),
  ];
  const shown = media.slice(0, MAX_MEDIA_ITEMS);
  const hidden = media.length - shown.length;
  if (hidden > 0 && embed.footer) {
    embed.footer.text += ` · +${hidden} more`;
  }

  const budget = new TextBudget();
  const components: V2TopLevelComponent[] = [];
  if (warning) {
    components.push(new TextDisplayBuilder().setContent(budget.take(warning)));
  }
  components.push(embedToContainer(embed, { budget, images: shown }));
  return components;
};

import {
  Client,
  ContainerBuilder,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  ThumbnailBuilder,
} from 'discord.js';
import {
  chunk,
  MEDIA_GALLERY_MAX_ITEMS,
  mediaGallery,
  renderFields,
  TextBudget,
  V2TopLevelComponent,
} from '../../shared/components-v2';
import { SnsEmbedConstants } from './sns-embed.constants';
import { IFxEmbed, orderedMedia } from './types';

/** At most 4 galleries of 10 items keeps the message well under 40 components. */
const MAX_MEDIA_ITEMS = MEDIA_GALLERY_MAX_ITEMS * 4;

export interface FxSnsMessageOptions {
  /** File names of uploaded attachments (videos), shown in the gallery. */
  attachmentNames?: string[];
  /** Videos Discord streams from their URL (not uploaded). */
  videoUrls?: string[];
  /**
   * What to show for each of data.videos (same index): an attachment://
   * name or the URL. Used with data.order to keep a mixed gallery in order.
   */
  videoRefs?: string[];
  /** Warning shown above the card (e.g. videos skipped for size). */
  warning?: string;
}

/** Escape text that goes inside markdown (keeps names like `*_*` literal). */
const esc = (s: string) => s.replace(/([\\*_~`|[\]<>#])/g, '\\$1');

/**
 * Masked links only render when their text is plain: Discord shows the raw
 * `[text](url)` if the text holds a timestamp, mention or markdown link.
 */
const maskedLink = (text: string, url?: string) =>
  url && !/[<>[\]]/.test(text) ? `[${text}](${url})` : text;

/** "**Name** ✅ ([@handle](url))", like the client's own tweet embeds. */
export function authorLine({ author }: IFxEmbed): string {
  const name = `**${esc(author.name)}**${author.verified ? ' ✅' : ''}`;
  if (author.handle)
    return `${name} (${maskedLink(`@${author.handle}`, author.url)})`;
  const linked = author.url ? `[${name}](${author.url})` : name;
  return author.context
    ? `${linked} on ${maskedLink(author.context.text, author.context.url)}`
    : linked;
}

export function footerLine(data: IFxEmbed): string {
  return `-# ${[
    data.platform ?? data.source,
    data.timestamp ? `<t:${data.timestamp}:R>` : '',
    `[Link](${data.url})`,
  ]
    .filter(Boolean)
    .join(' · ')}`;
}

/**
 * Card for one post: author and text beside the avatar, media gallery,
 * engagement stats, then platform · time · link. Built directly (not via
 * embedToContainer) so no text with timestamps ends up inside a link.
 */
export const FxSnsMessage = (
  data: IFxEmbed,
  _client?: Client,
  {
    attachmentNames = [],
    videoUrls = [],
    videoRefs,
    warning,
  }: FxSnsMessageOptions = {},
): V2TopLevelComponent[] => {
  const budget = new TextBudget();
  const components: V2TopLevelComponent[] = [];
  if (warning)
    components.push(new TextDisplayBuilder().setContent(budget.take(warning)));

  const footer = footerLine(data);
  const stats = data.stats ? `-# ${data.stats}` : '';
  const reserve = footer.length + stats.length + 2;

  const title = data.title
    ? `### ${maskedLink(data.title.slice(0, SnsEmbedConstants.EMBED_TITLE_LIMIT), data.url)}`
    : '';
  const head = budget.take(
    [
      authorLine(data),
      title,
      data.description.trim(),
      data.tags?.length ? data.tags.map((t) => `#${t}`).join('　') : '',
    ]
      .filter(Boolean)
      .join('\n'),
    reserve,
  );

  const container = new ContainerBuilder().setAccentColor(data.themeColor);
  if (data.thumbnail) {
    container.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(head))
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(data.thumbnail)),
    );
  } else {
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(head),
    );
  }

  if (data.fields?.length) {
    const fields = budget.take(renderFields(data.fields), reserve);
    if (fields)
      container
        .addSeparatorComponents(
          new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small),
        )
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(fields));
  }

  const media =
    data.order && videoRefs
      ? orderedMedia(data, videoRefs)
      : [
          ...attachmentNames.map((name) => `attachment://${name}`),
          ...videoUrls,
          ...(data.images ?? []),
        ];
  const shown = media.slice(0, MAX_MEDIA_ITEMS);
  for (const group of chunk(shown, MEDIA_GALLERY_MAX_ITEMS))
    container.addMediaGalleryComponents(mediaGallery(group));
  const hidden = media.length - shown.length;

  const tail = [
    stats,
    hidden > 0 ? `-# +${hidden} more` : '',
    data.note ? `-# ${data.note}` : '',
    budget.take(footer),
  ]
    .filter(Boolean)
    .join('\n');
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(tail));

  components.push(container);
  return components;
};

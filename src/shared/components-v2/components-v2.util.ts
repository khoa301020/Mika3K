import {
  ActionRowBuilder,
  APIEmbed,
  APIEmbedField,
  ContainerBuilder,
  EmbedBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageActionRowComponentBuilder,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  ThumbnailBuilder,
} from 'discord.js';

/**
 * Helpers for Discord "components v2" messages (IS_COMPONENTS_V2 flag).
 * Limits from https://docs.discord.com/developers/components/reference:
 * a v2 message has no `content`/`embeds`, at most 40 components in total,
 * and all Text Display content shares a 4000-character budget.
 */
export const V2_TEXT_LIMIT = 4000;
export const V2_COMPONENT_LIMIT = 40;
export const MEDIA_GALLERY_MAX_ITEMS = 10;

export type V2TopLevelComponent = ContainerBuilder | TextDisplayBuilder;
export type MessageRow = ActionRowBuilder<MessageActionRowComponentBuilder>;

/** Tracks the shared Text Display character budget of one message. */
export class TextBudget {
  constructor(public remaining = V2_TEXT_LIMIT) {}

  /** Returns `text` cut to what is left of the budget ('' when exhausted). */
  take(text: string, reserve = 0): string {
    const available = Math.max(0, this.remaining - reserve);
    const out =
      text.length <= available
        ? text
        : available > 1
          ? `${text.slice(0, available - 1)}…`
          : '';
    this.remaining -= out.length;
    return out;
  }
}

const textDisplay = (content: string) =>
  new TextDisplayBuilder().setContent(content);

const link = (text: string, url?: string) =>
  url ? `[${text.replace(/[[\]]/g, '')}](${url})` : text;

/** Renders embed fields; runs of single-line inline fields share one line. */
function renderFields(fields: APIEmbedField[]): string {
  const lines: string[] = [];
  let inlineRun: string[] = [];
  const flush = () => {
    if (inlineRun.length) lines.push(inlineRun.join(' · '));
    inlineRun = [];
  };
  for (const field of fields) {
    const value = field.value?.trim() || '-';
    if (field.inline && !value.includes('\n')) {
      inlineRun.push(`**${field.name}**: ${value}`);
    } else {
      flush();
      lines.push(`**${field.name}**\n${value}`);
    }
  }
  flush();
  return lines.join('\n');
}

export interface EmbedToContainerOptions {
  /** Shared budget for the whole message (create one per message). */
  budget: TextBudget;
  /** Extra image URLs shown in a gallery after the embed's own image. */
  images?: string[];
  /** Action rows placed at the bottom of the container. */
  rows?: MessageRow[];
}

/**
 * Converts an embed into a components-v2 Container so existing embed
 * builders can be reused: accent colour, author, linked title, description
 * (with the thumbnail as section accessory), fields, image gallery, footer
 * and timestamp, then optional action rows.
 */
export function embedToContainer(
  embed: EmbedBuilder | APIEmbed,
  { budget, images = [], rows = [] }: EmbedToContainerOptions,
): ContainerBuilder {
  const data: APIEmbed = embed instanceof EmbedBuilder ? embed.toJSON() : embed;
  const container = new ContainerBuilder();
  if (data.color !== undefined) container.setAccentColor(data.color);

  // Keep room for the footer line so it is never the part that gets cut.
  const footerParts = [
    data.footer?.text,
    data.timestamp
      ? `<t:${Math.floor(new Date(data.timestamp).getTime() / 1000)}:f>`
      : undefined,
  ].filter(Boolean);
  const footer = footerParts.length ? `-# ${footerParts.join(' · ')}` : '';
  const footerReserve = Math.min(footer.length, 200);

  const header = [
    data.author?.name ? `-# ${link(data.author.name, data.author.url)}` : '',
    data.title ? `### ${link(data.title, data.url)}` : '',
    data.description ?? '',
  ]
    .filter(Boolean)
    .join('\n');
  const headerText = budget.take(header, footerReserve);

  if (headerText) {
    if (data.thumbnail?.url) {
      container.addSectionComponents(
        new SectionBuilder()
          .addTextDisplayComponents(textDisplay(headerText))
          .setThumbnailAccessory(
            new ThumbnailBuilder().setURL(data.thumbnail.url),
          ),
      );
    } else {
      container.addTextDisplayComponents(textDisplay(headerText));
    }
  }

  const fieldsText = data.fields?.length
    ? budget.take(renderFields(data.fields), footerReserve)
    : '';
  if (fieldsText) container.addTextDisplayComponents(textDisplay(fieldsText));

  const gallery = [data.image?.url, ...images].filter(
    (url): url is string => !!url,
  );
  for (const group of chunk(gallery, MEDIA_GALLERY_MAX_ITEMS)) {
    container.addMediaGalleryComponents(mediaGallery(group));
  }

  const footerText = budget.take(footer);
  if (footerText) container.addTextDisplayComponents(textDisplay(footerText));

  // A container needs at least one child.
  if (!headerText && !fieldsText && !gallery.length && !footerText) {
    container.addTextDisplayComponents(textDisplay('​'));
  }

  if (rows.length) {
    container.addSeparatorComponents(
      new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small),
    );
    container.addActionRowComponents(...rows);
  }
  return container;
}

/** A Media Gallery with 1–10 items (URLs or `attachment://name`). */
export function mediaGallery(urls: string[]): MediaGalleryBuilder {
  return new MediaGalleryBuilder().addItems(
    urls
      .slice(0, MEDIA_GALLERY_MAX_ITEMS)
      .map((url) => new MediaGalleryItemBuilder().setURL(url)),
  );
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size)
    out.push(items.slice(i, i + size));
  return out;
}

/** Plain text of a v2 message's Text Displays (for quoting/searching). */
export function v2PlainText(components: readonly unknown[]): string {
  const texts: string[] = [];
  const walk = (node: any) => {
    if (!node) return;
    const json = typeof node.toJSON === 'function' ? node.toJSON() : node;
    if (typeof json.content === 'string') texts.push(json.content);
    for (const child of json.components ?? []) walk(child);
  };
  components.forEach(walk);
  return texts.join('\n').trim();
}

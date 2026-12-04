import {
  ActionRowBuilder,
  APIEmbed,
  APIEmbedField,
  ContainerBuilder,
  EmbedBuilder,
  FileBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageActionRowComponentBuilder,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  ThumbnailBuilder,
  MessageFlags,
  MessageFlagsBitField,
} from 'discord.js';
import type { BitFieldResolvable, MessageFlagsString } from 'discord.js';

type MessageFlagsResolvable = BitFieldResolvable<MessageFlagsString, number>;

/**
 * Helpers for Discord "components v2" messages (IS_COMPONENTS_V2 flag).
 * Limits from https://docs.discord.com/developers/components/reference:
 * a v2 message has no `content`/`embeds`, at most 40 components in total,
 * and all Text Display content shares a 4000-character budget.
 */
export const V2_TEXT_LIMIT = 4000;
export const V2_COMPONENT_LIMIT = 40;
export const MEDIA_GALLERY_MAX_ITEMS = 10;

export type V2TopLevelComponent =
  ContainerBuilder | TextDisplayBuilder | MediaGalleryBuilder | FileBuilder;
export type MessageRow = ActionRowBuilder<MessageActionRowComponentBuilder>;

/** Closes a code block left open when `text` was cut short. */
function closeCodeBlock(text: string, wasCut: boolean): string {
  if (!wasCut || (text.match(/```/g) ?? []).length % 2 === 0) return text;
  return `${text.slice(0, Math.max(0, text.length - 5))}…\n${'`'.repeat(3)}`;
}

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
    const fixed = closeCodeBlock(out, text.length > out.length);
    this.remaining -= fixed.length;
    return fixed;
  }
}

const textDisplay = (content: string) =>
  new TextDisplayBuilder().setContent(content);

const separator = (divider: boolean) =>
  new SeparatorBuilder()
    .setDivider(divider)
    .setSpacing(SeparatorSpacingSize.Small);

const link = (text: string, url?: string) =>
  url ? `[${text.replace(/[[\]]/g, (c) => `\\${c}`)}](${url})` : text;

/**
 * Width, in visible characters, of a line that fits a phone screen without
 * wrapping. Short inline fields are packed into lines up to this width.
 */
const PHONE_LINE_WIDTH = 38;
/** Only values this short (numbers, codes, scores) share a line. */
const PACKED_VALUE_MAX = 8;
/** Descriptions longer than this go below the thumbnail, not beside it. */
const SECTION_TEXT_MAX = 160;

/** Visible length of a markdown line (no `**`, links shown as their text). */
const visibleLength = (text: string) =>
  text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<t:\d+(:\w)?>/g, 'xxxxxxxxxxxxxxxxxxxx')
    .replace(/[*_`~]/g, '').length;

/**
 * Renders embed fields for a narrow screen, since v2 has no inline-field
 * grid: a field with a long or multi-line value gets its name on its own
 * line; short inline fields are packed side by side only while the line
 * still fits a phone, otherwise one per line.
 */
export function renderFields(fields: APIEmbedField[]): string {
  const blocks: string[] = [];
  let lines: string[] = [];
  let line: string[] = [];
  const flushLine = () => {
    if (line.length) lines.push(line.join('  ·  '));
    line = [];
  };
  const flushLines = () => {
    flushLine();
    if (lines.length) blocks.push(lines.join('\n'));
    lines = [];
  };
  for (const field of fields) {
    const name = field.name?.trim();
    const value = field.value?.trim() || '-';
    const pair = name && name !== '\u200b' ? `**${name}:** ${value}` : value;
    const short =
      !value.includes('\n') && visibleLength(value) <= PACKED_VALUE_MAX;
    if (field.inline && short) {
      const width = visibleLength([...line, pair].join('  ·  '));
      if (width > PHONE_LINE_WIDTH) flushLine();
      line.push(pair);
    } else if (
      !value.includes('\n') &&
      visibleLength(pair) <= 80 &&
      !value.startsWith('```')
    ) {
      flushLine();
      lines.push(pair);
    } else {
      flushLines();
      blocks.push(name && name !== '\u200b' ? `**${name}**\n${value}` : value);
    }
  }
  flushLines();
  return blocks.join('\n\n');
}

export interface EmbedToContainerOptions {
  /** Shared budget for the whole message (create one per message). */
  budget: TextBudget;
  /** Extra image URLs shown in a gallery after the embed's own image. */
  images?: string[];
  /** Non-image attachment URLs (`attachment://name`) shown as files. */
  files?: string[];
  /** Action rows placed at the bottom of the container. */
  rows?: MessageRow[];
  /**
   * All text in one Text Display, without separators: for messages with
   * several embeds, which would otherwise exceed 40 components.
   */
  compact?: boolean;
  /** Drop the thumbnail (saves two components per card). */
  noThumbnail?: boolean;
}

/**
 * Converts an embed into a components-v2 Container so existing embed
 * builders can be reused. Layout, top to bottom: author and linked title
 * (beside the thumbnail), description, divider, fields laid out for a
 * phone (see renderFields), image gallery, footer with timestamp, then
 * optional action rows.
 */
export function embedToContainer(
  embed: EmbedBuilder | APIEmbed,
  {
    budget,
    images = [],
    files = [],
    rows = [],
    compact = false,
    noThumbnail = false,
  }: EmbedToContainerOptions,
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
  const reserve = Math.min(footer.length, 200);

  const title = [
    data.author?.name ? `-# ${link(data.author.name, data.author.url)}` : '',
    data.title ? `### ${link(data.title, data.url)}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  const description = data.description?.trim() ?? '';
  const fields = data.fields?.length ? renderFields(data.fields) : '';
  const thumbnail = noThumbnail ? undefined : data.thumbnail?.url;
  const withThumbnail = (text: string) =>
    thumbnail
      ? container.addSectionComponents(
          new SectionBuilder()
            .addTextDisplayComponents(textDisplay(text))
            .setThumbnailAccessory(new ThumbnailBuilder().setURL(thumbnail)),
        )
      : container.addTextDisplayComponents(textDisplay(text));

  let hasText = false;
  if (compact) {
    const text = budget.take(
      [[title, description].filter(Boolean).join('\n'), fields]
        .filter(Boolean)
        .join('\n\n'),
      reserve,
    );
    const footerText = budget.take(footer);
    const all = [text, footerText].filter(Boolean).join('\n');
    if (all) withThumbnail(all);
    hasText = !!all;
  } else {
    // Beside a thumbnail the text column is narrow on phones: keep only
    // the title (and a short description) there, put long text below.
    const inSection = !thumbnail || description.length <= SECTION_TEXT_MAX;
    const head = budget.take(
      [title, inSection ? description : ''].filter(Boolean).join('\n'),
      reserve,
    );
    const body = inSection ? '' : budget.take(description, reserve);
    if (head || body) withThumbnail(head || body);
    if (head && body) container.addTextDisplayComponents(textDisplay(body));

    const fieldsText = fields ? budget.take(fields, reserve) : '';
    if (fieldsText) {
      if (head || body) container.addSeparatorComponents(separator(true));
      container.addTextDisplayComponents(textDisplay(fieldsText));
    }
    hasText = !!(head || body || fieldsText);
  }

  const gallery = [data.image?.url, ...images].filter(
    (url): url is string => !!url,
  );
  for (const group of chunk(gallery, MEDIA_GALLERY_MAX_ITEMS)) {
    container.addMediaGalleryComponents(mediaGallery(group));
  }
  for (const url of files) {
    container.addFileComponents(new FileBuilder().setURL(url));
  }

  if (!compact) {
    const footerText = budget.take(footer);
    if (footerText) {
      if (hasText) container.addSeparatorComponents(separator(false));
      container.addTextDisplayComponents(textDisplay(footerText));
      hasText = true;
    }
  }

  // A container needs at least one child.
  if (!hasText && !gallery.length && !files.length) {
    container.addTextDisplayComponents(textDisplay('\u200b'));
  }

  if (rows.length) {
    if (!compact) container.addSeparatorComponents(separator(true));
    container.addActionRowComponents(...rows);
  }
  return container;
}

/** Number of components a message body uses (Discord counts nested ones). */
export function countComponents(nodes: readonly unknown[]): number {
  const count = (node: any): number => {
    const json = typeof node?.toJSON === 'function' ? node.toJSON() : node;
    let n = 1;
    for (const child of json?.components ?? []) n += count(child);
    if (json?.accessory) n += 1;
    return n;
  };
  return nodes.reduce<number>((sum, node) => sum + count(node), 0);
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

type EmbedLike = EmbedBuilder | APIEmbed;

/** A classic message body as feature code builds it. */
export interface LegacyBody {
  content?: string | null;
  embeds?: readonly EmbedLike[] | null;
  components?: readonly MessageRow[] | null;
  flags?: MessageFlagsResolvable | null;
  [key: string]: unknown;
}

export type V2Body<T> = Omit<
  T,
  'content' | 'embeds' | 'components' | 'flags'
> & {
  components: (V2TopLevelComponent | MessageRow)[];
  flags: number;
};

/**
 * Turns a classic `{ content, embeds, components, flags }` body into a
 * components-v2 one: content becomes a Text Display on top, each embed a
 * Container, and the action rows go at the bottom of the last container.
 * Other options (files, allowedMentions, ...) pass through; the original
 * flags (e.g. Ephemeral) are kept and IsComponentsV2 is added.
 */
export function toV2<T extends LegacyBody>(body: T): V2Body<T> {
  const { content, embeds, components, flags, ...rest } = body;
  const list = [...(embeds ?? [])];
  const rows = [...(components ?? [])];

  // Attachments a v2 message does not reference are not shown, so every
  // attached file the embeds do not already use goes into the last card.
  const used = new Set(
    list.flatMap((e) => {
      const d = e instanceof EmbedBuilder ? e.toJSON() : e;
      return [d.image?.url, d.thumbnail?.url].filter(Boolean);
    }),
  );
  const names = attachmentNames(rest.files).filter(
    (name) => !used.has(`attachment://${name}`),
  );
  const images = names
    .filter((n) => IMAGE_EXT.test(n))
    .map((n) => `attachment://${n}`);
  const files = names
    .filter((n) => !IMAGE_EXT.test(n))
    .map((n) => `attachment://${n}`);

  const build = (compact: boolean, noThumbnail = false) => {
    const budget = new TextBudget();
    const out: (V2TopLevelComponent | MessageRow)[] = [];
    if (content) out.push(textDisplay(budget.take(content)));
    list.forEach((embed, index) => {
      const last = index === list.length - 1;
      out.push(
        embedToContainer(embed, {
          budget,
          compact,
          noThumbnail,
          rows: last ? rows : [],
          images: last ? images : [],
          files: last ? files : [],
        }),
      );
    });
    if (!list.length) {
      for (const group of chunk(images, MEDIA_GALLERY_MAX_ITEMS))
        out.push(mediaGallery(group));
      out.push(...files.map((url) => new FileBuilder().setURL(url)));
      out.push(...rows);
    }
    if (!out.length) out.push(textDisplay('\u200b'));
    return out;
  };
  let out = build(false);
  // Many cards in one message: first merge each card's text into one
  // Text Display, then also drop thumbnails, to stay within 40 components.
  if (countComponents(out) > V2_COMPONENT_LIMIT) out = build(true);
  if (countComponents(out) > V2_COMPONENT_LIMIT) out = build(true, true);

  return {
    ...rest,
    components: out,
    flags: new MessageFlagsBitField(flags ?? 0).add(MessageFlags.IsComponentsV2)
      .bitfield,
  };
}

const IMAGE_EXT = /\.(png|jpe?g|gif|webp)$/i;

function attachmentNames(files: unknown): string[] {
  if (!Array.isArray(files)) return [];
  return files
    .map((f: any) => (typeof f?.name === 'string' ? f.name : null))
    .filter((n): n is string => !!n);
}

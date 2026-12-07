import { dayjs } from '../../shared/utils/datetime.util';
import { IFxEmbed } from './types';

/** Telegram limits: caption under media vs. plain text message. */
export const TG_CAPTION_LIMIT = 1024;
export const TG_TEXT_LIMIT = 4096;
/** A media group holds 2–10 items. */
export const TG_MEDIA_GROUP_MAX = 10;

export const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (s: string) => escapeHtml(s).replace(/"/g, '&quot;');
const a = (text: string, url?: string) =>
  url ? `<a href="${escapeAttr(url)}">${text}</a>` : text;

/** Discord markdown left in provider text (quotes, masked links) → plain. */
function plainText(md: string): string {
  return md
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1 ($2)')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/<t:(\d+):[a-zA-Z]>/g, (_m, unix: string) =>
      dayjs
        .unix(Number(unix))
        .utcOffset(7 * 60)
        .format('DD/MM/YYYY HH:mm'),
    );
}

export interface SnsTelegramMedia {
  type: 'photo' | 'video';
  url: string;
  /** Video cover, shown instead when the video is too big to send. */
  thumb?: string;
}

/** A button under the card; matches grammY's InlineKeyboardButton shapes we use. */
export type SnsTelegramButton =
  { text: string; url: string } | { text: string; copy_text: { text: string } };

export interface SnsTelegramView {
  /** HTML; fits a caption when there is media, a message otherwise. */
  text: string;
  /** Every media item (videos first); the card shows the first, the album button sends all. */
  media: SnsTelegramMedia[];
  /** Blur the media (post flagged NSFW). */
  spoiler: boolean;
  /** The post itself: the link Telegram previews for a text-only reply. */
  url: string;
  /** Stats row (tap to copy) and the "Mở trên …" row. */
  keyboard: SnsTelegramButton[][];
}

/** Body longer than this (or more lines) starts collapsed. */
const EXPANDABLE_CHARS = 300;
const EXPANDABLE_LINES = 6;
const TZ_OFFSET = 7 * 60;
/** Tags beyond this are dropped so the post text keeps room in a caption. */
const TAGS_MAX_CHARS = 400;

/** "𝕏" → "X"; "HoYoLAB · Honkai: Star Rail" → "HoYoLAB"; "Pixiv (phixiv)" → "Pixiv". */
export function platformLabel(data: IFxEmbed): string {
  const p = (data.platform ?? data.source)
    .split(' · ')[0]
    .replace(/\s*\(.*\)$/, '');
  return p === '𝕏' ? 'X' : p;
}

/**
 * Telegram date entity: tap for the full date and time in the reader's own
 * timezone. Shown as the time for today's posts, the date for older ones.
 */
export function timeTag(unix: number, now = dayjs()): string {
  const t = dayjs.unix(unix).utcOffset(TZ_OFFSET);
  const short = t.isSame(now.utcOffset(TZ_OFFSET), 'day')
    ? t.format('HH:mm')
    : t.format('DD/MM/YYYY');
  return `<tg-time unix="${unix}">${short}</tg-time>`;
}

/**
 * The SNS card as a Telegram message:
 *   [date] Name ✅ (@handle)
 *   Title
 *   ┃ body (expandable blockquote when long)
 * with stats as copy buttons and a "Mở trên …" button below. Only the first
 * media item goes with the card (an album cannot carry buttons); the
 * handler adds a "Xem album" button for the rest. NSFW media get the
 * spoiler blur, since Telegram has no NSFW channels.
 */
export function snsTelegramView(
  data: IFxEmbed,
  now = dayjs(),
): SnsTelegramView {
  const { author } = data;
  const name = `<b>${escapeHtml(author.name)}</b>${author.verified ? ' ✅' : ''}`;
  const authorLine = author.handle
    ? `${name} (${a(`@${escapeHtml(author.handle)}`, author.url)})`
    : author.context
      ? `${a(name, author.url)} on ${a(escapeHtml(author.context.text), author.context.url)}`
      : a(name, author.url);
  const head = data.timestamp
    ? `[${timeTag(data.timestamp, now)}] ${authorLine}`
    : authorLine;
  const title = data.title ? `<b>${escapeHtml(data.title)}</b>` : '';

  // Stats become buttons; something that is not a list of counts (an X
  // profile's "📅 Joined <date>") stays in the text.
  const statsInText = Boolean(data.stats?.includes('<t:'));
  const statsLine = statsInText ? escapeHtml(plainText(data.stats!)) : '';
  const stats = data.stats && !statsInText ? data.stats.split(' · ') : [];

  const media: SnsTelegramMedia[] = [
    ...(data.videos ?? []).map((url, i) => ({
      type: 'video' as const,
      url,
      ...(data.videoThumbs?.[i] ? { thumb: data.videoThumbs[i] } : {}),
    })),
    ...(data.images ?? []).map((url) => ({ type: 'photo' as const, url })),
  ];

  const raw = plainText(data.description.trim());
  // Tags (pixiv) in their own collapsed quote, above the text. No '#':
  // pixiv tags hold "/" and spaces, which Telegram hashtags cut in half.
  const tagItems: string[] = [];
  for (const t of data.tags ?? []) {
    const item = `🏷️ ${escapeHtml(t)}`;
    if (tagItems.join('  ').length + item.length > TAGS_MAX_CHARS) break;
    tagItems.push(item);
  }
  const tags = tagItems.length
    ? `<blockquote expandable>${tagItems.join('  ')}</blockquote>`
    : '';

  // Fit the post text into what the limit leaves after the fixed lines.
  const limit = media.length ? TG_CAPTION_LIMIT : TG_TEXT_LIMIT;
  const fixed = [head, title, tags, statsLine].filter(Boolean).join('\n');
  const room =
    limit - fixed.length - '<blockquote expandable></blockquote>'.length - 2;
  let body = escapeHtml(raw);
  if (body.length > room) {
    // Cut on the raw text so no HTML entity is split in half.
    let n = Math.max(0, room - 1);
    while (n > 0 && escapeHtml(raw.slice(0, n)).length > room - 1) n--;
    body = n > 0 ? `${escapeHtml(raw.slice(0, n).trimEnd())}…` : '';
  }
  const expandable =
    raw.length > EXPANDABLE_CHARS || raw.split('\n').length > EXPANDABLE_LINES;
  const quote = body
    ? `<blockquote${expandable ? ' expandable' : ''}>${body}</blockquote>`
    : '';

  const text = [head, title, tags, quote, statsLine].filter(Boolean).join('\n');
  const keyboard: SnsTelegramButton[][] = [
    ...(stats.length
      ? [stats.map((s) => ({ text: s, copy_text: { text: s } }))]
      : []),
    [{ text: `Mở trên ${platformLabel(data)}`, url: data.url }],
  ];
  return { text, media, spoiler: Boolean(data.nsfw), url: data.url, keyboard };
}

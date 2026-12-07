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
}

export interface SnsTelegramView {
  /** HTML; fits a caption when there is media, a message otherwise. */
  text: string;
  media: SnsTelegramMedia[];
  /** Blur the media (post flagged NSFW). */
  spoiler: boolean;
  /** The post itself: the link Telegram previews for a text-only reply. */
  url: string;
}

/**
 * The SNS card as a Telegram message: same lines as the Discord card
 * (author, title, text, stats, platform · time · link) in Telegram HTML.
 * Media go in an album; NSFW posts get the spoiler blur instead of being
 * hidden, since Telegram has no NSFW channels.
 */
export function snsTelegramView(data: IFxEmbed): SnsTelegramView {
  const { author } = data;
  const name = `<b>${escapeHtml(author.name)}</b>${author.verified ? ' ✅' : ''}`;
  const authorLine = author.handle
    ? `${name} (${a(`@${escapeHtml(author.handle)}`, author.url)})`
    : author.context
      ? `${a(name, author.url)} on ${a(escapeHtml(author.context.text), author.context.url)}`
      : a(name, author.url);

  const title = data.title
    ? `<b>${a(escapeHtml(data.title), data.url)}</b>`
    : '';
  const footer = [
    escapeHtml(data.platform ?? data.source),
    data.timestamp
      ? dayjs
          .unix(data.timestamp)
          .utcOffset(7 * 60)
          .format('DD/MM/YYYY HH:mm')
      : '',
    a('Link', data.url),
  ]
    .filter(Boolean)
    .join(' · ');
  const tail = [data.stats ? escapeHtml(data.stats) : '', `<i>${footer}</i>`]
    .filter(Boolean)
    .join('\n');

  const media: SnsTelegramMedia[] = [
    ...(data.videos ?? []).map((url) => ({ type: 'video' as const, url })),
    ...(data.images ?? []).map((url) => ({ type: 'photo' as const, url })),
  ].slice(0, TG_MEDIA_GROUP_MAX);

  // Fit the post text into what the limit leaves after the fixed lines.
  const limit = media.length ? TG_CAPTION_LIMIT : TG_TEXT_LIMIT;
  const fixed = [authorLine, title, tail].filter(Boolean).join('\n');
  const room = limit - fixed.length - 4;
  let body = escapeHtml(plainText(data.description.trim()));
  if (body.length > room) {
    // Cut on the raw text so no HTML entity is split in half.
    const raw = plainText(data.description.trim());
    let n = Math.max(0, room - 1);
    while (n > 0 && escapeHtml(raw.slice(0, n)).length > room - 1) n--;
    body = n > 0 ? `${escapeHtml(raw.slice(0, n).trimEnd())}…` : '';
  }

  const text = [authorLine, title, body, tail].filter(Boolean).join('\n');
  return { text, media, spoiler: Boolean(data.nsfw), url: data.url };
}

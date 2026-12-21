import { dayjs } from '../../shared/utils/datetime.util';
import { escapeHtml, platformLabel } from './sns-embed.telegram.view';
import { IFxEmbed, orderedMedia } from './types';

/** Rich messages hold at most 50 media. */
export const TG_RICH_MEDIA_MAX = 50;
/** Body longer than this (or more lines) starts collapsed. */
const EXPANDABLE_CHARS = 300;
const EXPANDABLE_LINES = 6;
/** Keeps the message well under the 32768-character rich message limit. */
const BODY_MAX_CHARS = 3500;
const TZ_OFFSET = 7 * 60;

const attr = (s: string) => escapeHtml(s).replace(/"/g, '&quot;');
const a = (text: string, url?: string) =>
  url ? `<a href="${attr(url)}">${text}</a>` : text;

/**
 * Telegram date entity: the reader's client shows it in their own locale and
 * timezone (tap for the full date). The text inside is what clients that do
 * not render it show, so it is a real date, never the raw unix time.
 */
export const richDate = (unix: number): string =>
  `<tg-time unix="${unix}" format="d">${dayjs
    .unix(unix)
    .utcOffset(TZ_OFFSET)
    .format('DD/MM/YYYY')}</tg-time>`;

/** Provider text (Discord markdown, <t:…> stamps) → rich message HTML. */
function richText(md: string): string {
  const stamps: string[] = [];
  const text = md
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/<t:(\d+):[a-zA-Z]>/g, (_m, unix: string) => {
      stamps.push(richDate(Number(unix)));
      return `\u0000${stamps.length - 1}\u0000`;
    });
  return escapeHtml(text)
    .replace(/\u0000(\d+)\u0000/g, (_m, i: string) => stamps[Number(i)])
    .replace(/\n/g, '<br>');
}

export interface SnsRichOptions {
  /** Blur every media item (NSFW post, blur on in this chat). */
  spoiler?: boolean;
  /** Leave the media out (fallback when Telegram cannot fetch it). */
  noMedia?: boolean;
  /** Videos Telegram cannot fetch (over 20 MB): shown by their cover, linked by a button. */
  tooBigVideos?: string[];
}

/**
 * The SNS card as a Telegram rich message (Bot API 10.1):
 *
 *   Name ✅ @handle · date
 *   ### Title
 *   [photo / video, or a slideshow of every item]
 *   ┃ 🏷️ tags (pixiv, collapsed)
 *   ┃ post text (collapsed when long)
 *   footer: stats, small
 *   [Mở trên …] [▶️ Video]
 */
export function snsTelegramRich(
  data: IFxEmbed,
  { spoiler = false, noMedia = false, tooBigVideos = [] }: SnsRichOptions = {},
): string {
  const { author } = data;
  const name = `<b>${escapeHtml(author.name)}</b>${author.verified ? ' ✅' : ''}`;
  const who = author.handle
    ? `${name} ${a(`@${escapeHtml(author.handle)}`, author.url)}`
    : author.context
      ? `${a(name, author.url)} · ${a(escapeHtml(author.context.text), author.context.url)}`
      : a(name, author.url);
  const head = `<p>${who}${data.timestamp ? ` · ${richDate(data.timestamp)}` : ''}</p>`;
  const title = data.title ? `<h3>${escapeHtml(data.title)}</h3>` : '';

  const blur = spoiler ? ' tg-spoiler' : '';
  const covers = (data.videos ?? []).map((v, i) =>
    tooBigVideos.includes(v) ? data.videoThumbs?.[i] || '' : null,
  );
  const items = noMedia
    ? []
    : orderedMedia(
        data,
        (data.videos ?? []).map((v, i) =>
          covers[i] === null
            ? `<video src="${attr(v)}"${blur}></video>`
            : covers[i]
              ? `<img src="${attr(covers[i]!)}"${blur}/>`
              : '',
        ),
        (data.images ?? []).map((u) => `<img src="${attr(u)}"${blur}/>`),
      ).slice(0, TG_RICH_MEDIA_MAX);
  const media =
    items.length > 1
      ? `<tg-slideshow>${items.join('')}</tg-slideshow>`
      : (items[0] ?? '');

  // No '#': pixiv tags hold "/" and spaces, which hashtags cut in half.
  const tags = data.tags?.length
    ? `<blockquote expandable>${data.tags.map((t) => `🏷️ ${escapeHtml(t)}`).join('  ')}</blockquote>`
    : '';
  let raw = data.description.trim();
  if (raw.length > BODY_MAX_CHARS)
    raw = `${raw.slice(0, BODY_MAX_CHARS).trimEnd()}…`;
  const expandable =
    raw.length > EXPANDABLE_CHARS || raw.split('\n').length > EXPANDABLE_LINES;
  const body = raw
    ? `<blockquote${expandable ? ' expandable' : ''}>${richText(raw)}</blockquote>`
    : '';
  const footer = data.stats ? `<footer>${richText(data.stats)}</footer>` : '';

  // Too big for Telegram and no cover to show instead. In a carousel it is
  // left out with a note; a post that is just that video keeps its button.
  const slides = (data.videos?.length ?? 0) + (data.images?.length ?? 0);
  const carousel = slides > 1;
  const dropped =
    noMedia || !carousel ? 0 : covers.filter((c) => c === '').length;
  const notice = dropped
    ? `<p><i>⚠️ ${dropped} video quá 20 MB nên không hiển thị được, xem trực tiếp trên ${escapeHtml(platformLabel(data))}.</i></p>`
    : '';
  const note = data.note ? `<p><i>${escapeHtml(data.note)}</i></p>` : '';

  const buttons = [
    `<tg-button type="url" url="${attr(data.url)}">Mở trên ${escapeHtml(platformLabel(data))}</tg-button>`,
    ...tooBigVideos
      .filter((v) => !carousel || covers[(data.videos ?? []).indexOf(v)])
      .slice(0, 2)
      .map(
        (v, i) =>
          `<tg-button type="url" url="${attr(v)}">▶️ Video${tooBigVideos.length > 1 ? ` ${i + 1}` : ''}</tg-button>`,
      ),
  ];
  return [
    head,
    title,
    media,
    notice,
    note,
    tags,
    body,
    footer,
    `<tg-button-row>${buttons.join('')}</tg-button-row>`,
  ]
    .filter(Boolean)
    .join('\n');
}

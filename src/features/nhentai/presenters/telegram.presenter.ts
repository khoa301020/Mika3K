import { InlineKeyboard } from 'grammy';
import { NHentaiView, NHentaiViewField } from '../nhentai.view';

/** Telegram limit for a photo caption, counted on the visible text. */
const CAPTION_MAX = 1024;
/** Shown one per line in the quote block, in this order. */
const INFO_FIELDS: Array<[NHentaiViewField['key'], string]> = [
  ['artist', 'Artist'],
  ['parody', 'Parody'],
  ['character', 'Character'],
  ['language', 'Language'],
];

export const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Length of the text Telegram shows, i.e. without tags and with entities decoded. */
const visibleLength = (html: string): number =>
  html.replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt|quot);/g, '_').length;

/**
 * HTML caption (https://core.telegram.org/bots/api#html-style):
 *   bold linked title, italic original title,
 *   code · pages · favorites,
 *   a quote with artist / parody / character / language,
 *   tags in an expandable quote, trimmed to fit the caption limit.
 * Empty ("none") groups are left out.
 */
export const nhentaiTelegramCaption = (view: NHentaiView): string => {
  const byKey = new Map(view.tagFields.map((f) => [f.key, f.value]));
  const has = (k: NHentaiViewField['key']) =>
    !!byKey.get(k) && byKey.get(k) !== 'none';

  const head = [`<b><a href="${view.url}">${escapeHtml(view.title)}</a></b>`];
  if (view.originalTitle) head.push(`<i>${escapeHtml(view.originalTitle)}</i>`);
  head.push(
    '',
    `<code>#${view.id}</code> · ${view.pages} trang · ♥ ${view.favorites.toLocaleString('en-US')}`,
  );

  const info = INFO_FIELDS.filter(([k]) => has(k)).map(
    ([k, label]) => `<b>${label}:</b> ${escapeHtml(byKey.get(k)!)}`,
  );
  if (info.length) head.push('', `<blockquote>${info.join('\n')}</blockquote>`);

  let caption = head.join('\n');
  if (!has('tag')) return caption;

  // Add tags one by one while they fit.
  const room = CAPTION_MAX - visibleLength(caption) - 2;
  const tags: string[] = [];
  let used = 0;
  for (const tag of byKey.get('tag')!.split(', ')) {
    const add = (tags.length ? 3 : 0) + tag.length;
    if (used + add > room - 2) break;
    tags.push(escapeHtml(tag));
    used += add;
  }
  if (tags.length) {
    caption += `\n<blockquote expandable>${tags.join(' · ')}</blockquote>`;
  }
  return caption;
};

export const nhentaiTelegramKeyboard = (view: NHentaiView): InlineKeyboard =>
  new InlineKeyboard().url('📖 Đọc', view.url);

/** 244702 → "245K", 1200000 → "1.2M". */
const compactCount = (n: number): string =>
  new Intl.NumberFormat('en-US', {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(n);

const attr = (s: string): string => escapeHtml(s).replace(/"/g, '&quot;');

/**
 * Rich message (Bot API 10.1, Rich HTML), no 1024-char caption limit:
 *   cover, linked heading, original title,
 *   a compact table of the gallery's facts, every tag in a collapsible
 *   section, and the Read button inside the message.
 * Pass `withCover: false` when Telegram cannot fetch the cover.
 */
export const nhentaiTelegramRichHtml = (
  view: NHentaiView,
  {
    withCover = true,
    spoilerCover = false,
    countTag = 'sub',
  }: {
    withCover?: boolean;
    /** Blur the cover: for chats that have not allowed NSFW. */
    spoilerCover?: boolean;
    /** How tag counts are set: small raised or lowered text. */
    countTag?: 'sup' | 'sub';
  } = {},
): string => {
  const byKey = new Map(view.tagFields.map((f) => [f.key, f.value]));
  const value = (k: NHentaiViewField['key']) => {
    const v = byKey.get(k);
    return v && v !== 'none' ? v : null;
  };

  const rows: Array<[string, string]> = [
    ['Code', `<code>${view.id}</code>`],
    ['Pages', String(view.pages)],
    ['Favorites', `♥ ${view.favorites.toLocaleString('en-US')}`],
  ];
  for (const [k, label] of INFO_FIELDS) {
    const v = value(k);
    if (v) rows.push([label, escapeHtml(v)]);
  }
  if (view.uploadedAt) {
    const unix = Math.floor(view.uploadedAt.getTime() / 1000);
    rows.push([
      'Uploaded',
      `<tg-time unix="${unix}" format="d">${view.uploadedAt.toISOString().slice(0, 10)}</tg-time>`,
    ]);
  }

  const parts: string[] = [];
  if (withCover) {
    parts.push(
      `<figure><img src="${attr(view.coverUrl)}"${spoilerCover ? ' tg-spoiler' : ''}/></figure>`,
    );
  }
  parts.push(
    `<h3><a href="${attr(view.url)}">${escapeHtml(view.title)}</a></h3>`,
  );
  if (view.originalTitle) {
    parts.push(`<p><i>${escapeHtml(view.originalTitle)}</i></p>`);
  }
  parts.push(
    '<table compact>' +
      rows
        .map(([k, v]) => `<tr><th align="left">${k}</th><td>${v}</td></tr>`)
        .join('') +
      '</table>',
  );
  const tags = view.tagFields.find((f) => f.key === 'tag')?.items ?? [];
  if (tags.length) {
    const list = tags
      .map(
        (t) =>
          `<i>${escapeHtml(t.name)}</i>${t.count ? ` <${countTag}>${compactCount(t.count)}</${countTag}>` : ''}`,
      )
      .join(' · ');
    parts.push(
      `<details><summary>Tags (${tags.length})</summary><p>${list}</p></details>`,
    );
  }
  parts.push(
    `<p><tg-button type="url" style="primary" url="${attr(view.url)}">📖 Đọc</tg-button></p>`,
  );
  return parts.join('');
};

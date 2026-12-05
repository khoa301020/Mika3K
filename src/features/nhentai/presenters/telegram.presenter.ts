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

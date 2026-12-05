import { InlineKeyboard } from 'grammy';
import { NHentaiView } from '../nhentai.view';

const CAPTION_MAX = 1024;
const ICONS: Record<string, string> = {
  parody: '🎭',
  character: '👤',
  artist: '✏️',
  language: '🌐',
  tag: '🏷',
};

export const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** HTML caption; tags come last so trimming only shortens the tag list. */
export const nhentaiTelegramCaption = (view: NHentaiView): string => {
  const lines = [
    `<b>${escapeHtml(view.title)}</b>`,
    `🔢 <code>${view.id}</code> · 📄 ${view.pages} trang · ❤️ ${view.favorites}`,
    ...view.tagFields.map(
      (f) => `${ICONS[f.key]} <b>${f.label}:</b> ${escapeHtml(f.value)}`,
    ),
  ];
  const caption = lines.join('\n');
  if (caption.length <= CAPTION_MAX) return caption;
  return caption.slice(0, CAPTION_MAX - 1).replace(/&[a-z]*$/, '') + '…';
};

export const nhentaiTelegramKeyboard = (view: NHentaiView): InlineKeyboard =>
  new InlineKeyboard().url('📖 Đọc', view.url);

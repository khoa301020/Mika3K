import { GAME_STYLE, IHoyoCard } from './hoyolab-card';

/**
 * Telegram Rich Messages (Bot API 10.1+, `sendRichMessage`): headings,
 * tables and collapsible blocks in Markdown. Card lines are written in the
 * Discord subset; this turns them into rich Markdown.
 */

/** Escape text that must not be read as Markdown (names, nicknames). */
export const richEscape = (s: string) =>
  String(s).replace(/([\\`*_~|[\]<>#=])/g, '\\$1');

const fmtShort = (unix: number) =>
  new Date(unix * 1000).toLocaleString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
  });

/**
 * Localised time. `r` = relative ("in 3 days"); the alt text is what old
 * clients show and must not be empty, or Telegram drops the entity.
 */
export const richTime = (unix: number, format = 'r') =>
  `![${fmtShort(unix)}](tg://time?unix=${unix}&format=${format})`;

/** One Discord-subset line → rich Markdown (hard breaks between rows). */
export function lineToRich(line: string): string {
  return line
    .split('\n')
    .map((row) =>
      row
        .replace(/<t:(\d+)(?::([a-zA-Z]))?>/g, (_, n, f) =>
          richTime(Number(n), f === 'R' || !f ? 'r' : 'wdt'),
        )
        .replace(/<(https?:\/\/[^>\s]+)>/g, '$1')
        .replace(/^-# (.+)$/, '_$1_'),
    )
    .join('  \n');
}

export function renderCardRich(card: IHoyoCard): string {
  const parts = [`# ${card.title}`];
  const notice = () =>
    card.notice?.length
      ? [card.notice.map((l) => `> ${lineToRich(l)}`).join('  \n')]
      : [];
  if (card.overview)
    parts.push(card.overview.map(lineToRich).join('  \n'), ...notice(), '---');
  card.games.forEach((g, i) => {
    const style = GAME_STYLE[g.game];
    if (i) parts.push('---');
    parts.push(`## ${style.emoji} ${style.name}`);
    for (const a of g.accounts) {
      parts.push(`**${richEscape(a.nickname)}** · \`${a.uid}\``);
      parts.push(a.rich ?? a.lines.map(lineToRich).join('  \n'));
    }
  });
  if (card.footer) parts.push('---', `_${lineToRich(card.footer)}_`);
  if (!card.overview) parts.push(...notice());
  return parts.join('\n\n');
}

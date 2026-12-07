const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const fmtTime = (unix: number): string =>
  new Date(unix * 1000).toLocaleString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
  });

/**
 * Turn the Discord-flavoured reminder text into Telegram HTML: `**b**`,
 * `` `code` ``, `<t:unix:R>` timestamps and `<url>` links.
 */
export function discordToTelegramHtml(text: string): string {
  const stamps: string[] = [];
  let s = text
    .replace(/<t:(\d+)(?::[a-zA-Z])?>/g, (_, n) => {
      stamps.push(`lúc ${fmtTime(Number(n))}`);
      return `\u0000${stamps.length - 1}\u0000`;
    })
    .replace(/<(https?:\/\/[^>\s]+)>/g, '$1');
  s = escapeHtml(s)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/^([├└┌│ ]*)-# (.+)$/gm, '$1<i>$2</i>')
    .replace(/\u0000(\d+)\u0000/g, (_, i) => stamps[Number(i)]);
  return s;
}

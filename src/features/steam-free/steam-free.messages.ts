import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
} from 'discord.js';

export interface ISteamFreeDeal {
  appId: string;
  name: string;
  /** Steam app type: game, dlc, … */
  type: string;
  /** Name of the base game when this is a DLC. */
  baseGame?: string | null;
  url: string;
  image?: string | null;
  description?: string | null;
  originalPrice?: string | null;
  endsAt?: Date | null;
}

export const STEAM_COLOR = 0x66c0f4;

const escMd = (s: string) => s.replace(/([\*_~`|[\]()<>#])/g, '\$1');
const escHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const kind = (d: ISteamFreeDeal) =>
  d.type === 'dlc'
    ? `DLC${d.baseGame ? ` của ${d.baseGame}` : ''}`
    : d.type === 'game'
      ? 'Game'
      : d.type;

const short = (s: string, n = 220) =>
  s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s;

/** Discord components-v2 card for one free-to-keep offer. */
export function discordDealCard(d: ISteamFreeDeal) {
  const ts = d.endsAt ? Math.floor(d.endsAt.getTime() / 1000) : null;
  const lines = [
    '-# 🎁 Miễn phí trên Steam',
    `## [${escMd(d.name)}](${d.url})`,
    `-# ${escMd(kind(d))}`,
  ];
  if (d.description) lines.push(escMd(short(d.description)));
  const info = [
    `💰 ${d.originalPrice ? `~~${d.originalPrice}~~ → ` : ''}**Miễn phí**`,
    ts ? `⏰ Hết hạn <t:${ts}:f> (<t:${ts}:R>)` : '⏰ Chưa rõ hạn cuối',
  ];

  const c = new ContainerBuilder()
    .setAccentColor(STEAM_COLOR)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(lines.join('\n')),
    );
  if (d.image) {
    c.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder().setURL(d.image),
      ),
    );
  }
  c.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(info.join('\n')),
  )
    .addSeparatorComponents(
      new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small),
    )
    .addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setStyle(ButtonStyle.Link)
          .setLabel('Nhận trên Steam')
          .setURL(d.url),
      ),
    );
  return { components: [c], flags: MessageFlags.IsComponentsV2 as const };
}

const fmtVn = (d: Date) =>
  new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(d);

/** Days/hours left, Vietnamese. */
export function timeLeft(end: Date, now = new Date()): string {
  const ms = end.getTime() - now.getTime();
  if (ms <= 0) return 'đã hết hạn';
  const h = Math.floor(ms / 3600_000);
  if (h < 24) return `còn ${Math.max(1, h)} giờ`;
  const days = Math.floor(h / 24);
  const rest = h % 24;
  return `còn ${days} ngày${rest ? ` ${rest} giờ` : ''}`;
}

/** Telegram rich-HTML card. The image goes in as media id `img`. */
export function telegramDealHtml(d: ISteamFreeDeal, now = new Date()): string {
  const parts = [
    '<p><i>🎁 Miễn phí trên Steam</i></p>',
    `<h3><a href="${d.url}">${escHtml(d.name)}</a></h3>`,
    `<p><i>${escHtml(kind(d))}</i></p>`,
  ];
  if (d.image) parts.push('<figure><img src="tg://photo?id=img"/></figure>');
  if (d.description) parts.push(`<p>${escHtml(short(d.description))}</p>`);
  // Notice box: what it costs and until when, the part people act on.
  parts.push(
    `<aside>💰 ${d.originalPrice ? `<s>${escHtml(d.originalPrice)}</s> → ` : ''}<b>Miễn phí</b><br/>` +
      (d.endsAt
        ? `⏰ Hết hạn <b>${fmtVn(d.endsAt)}</b> (${timeLeft(d.endsAt, now)})`
        : '⏰ Chưa rõ hạn cuối') +
      '</aside>',
  );
  return parts.join('');
}

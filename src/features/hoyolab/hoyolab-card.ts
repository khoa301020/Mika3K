import {
  ContainerBuilder,
  MessageFlags,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
} from 'discord.js';
import type { THoyoGame } from './types/hoyolab';
import { discordToTelegramHtml } from './hoyolab-telegram.format';

/**
 * One HoYoLAB notification, independent of platform: a title and one block
 * per game, each with one entry per account. Lines use the Discord markdown
 * subset (`**`, `` ` ``, `<t:…:R>`) that the Telegram renderer converts.
 */
export interface IHoyoCard {
  title: string;
  games: IHoyoCardGame[];
  footer?: string;
  /** Warnings shown apart from the game blocks (one line each). */
  notice?: string[];
  /**
   * Summary lines. When set, the title, these lines and the notice get a
   * card of their own, before the per-game cards.
   */
  overview?: string[];
}

export interface IHoyoCardGame {
  game: THoyoGame;
  accounts: IHoyoCardAccount[];
}

export interface IHoyoCardAccount {
  nickname: string;
  uid: string;
  lines: string[];
  /** Discord blocks shown with separators, replacing `lines`. */
  sections?: string[];
  /** Telegram rich Markdown replacing `lines` (tables, details). */
  rich?: string;
}

export const GAME_STYLE: Record<
  THoyoGame,
  { name: string; emoji: string; color: number }
> = {
  genshin: { name: 'Genshin Impact', emoji: '🌍', color: 0x4fa3e0 },
  hsr: { name: 'Honkai: Star Rail', emoji: '🚂', color: 0x9b7be0 },
  zzz: { name: 'Zenless Zone Zero', emoji: '📺', color: 0xf2c12e },
  hi3: { name: 'Honkai Impact 3rd', emoji: '⚔️', color: 0xe5609a },
};

/**
 * `▰▰▰▱` for cur/max. Small maxima (daily tasks 4/4) get one cell per
 * unit; larger ones are scaled to `width` cells.
 */
export function progressBar(cur: number, max: number, width = 10): string {
  if (max <= 0) return '';
  const cells = max <= width ? max : width;
  const filled = Math.max(0, Math.min(cells, Math.floor((cur / max) * cells)));
  return '▰'.repeat(filled) + '▱'.repeat(cells - filled);
}

/** Groups flat per-account entries by game, keeping first-seen order. */
export function groupByGame(
  entries: Array<IHoyoCardAccount & { game: THoyoGame }>,
): IHoyoCardGame[] {
  const games: IHoyoCardGame[] = [];
  for (const { game, ...account } of entries) {
    let g = games.find((x) => x.game === game);
    if (!g) games.push((g = { game, accounts: [] }));
    g.accounts.push(account);
  }
  return games;
}

const accountHeader = (a: IHoyoCardAccount) =>
  `**${a.nickname}** · \`${a.uid}\``;

/** Components V2 body: one accent-coloured container per game. */
export function renderCardDiscord(card: IHoyoCard) {
  const containers = card.games.map((g, i) => {
    const style = GAME_STYLE[g.game];
    const c = new ContainerBuilder().setAccentColor(style.color);
    const heading = card.overview
      ? `### ${style.emoji} ${style.name}`
      : i === 0
        ? `### ${card.title}\n-# ${style.emoji} ${style.name}`
        : `-# ${style.emoji} ${style.name}`;
    c.addTextDisplayComponents(new TextDisplayBuilder().setContent(heading));
    g.accounts.forEach((a, j) => {
      if (j > 0)
        c.addSeparatorComponents(
          new SeparatorBuilder()
            .setDivider(true)
            .setSpacing(SeparatorSpacingSize.Small),
        );
      if (a.sections) {
        c.addTextDisplayComponents(
          new TextDisplayBuilder().setContent(accountHeader(a)),
        );
        for (const sec of a.sections)
          c.addSeparatorComponents(
            new SeparatorBuilder()
              .setDivider(false)
              .setSpacing(SeparatorSpacingSize.Small),
          ).addTextDisplayComponents(new TextDisplayBuilder().setContent(sec));
        return;
      }
      c.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
          [accountHeader(a), ...a.lines].join('\n'),
        ),
      );
    });
    if (card.footer && i === card.games.length - 1)
      c.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(`-# ${card.footer}`),
      );
    return c;
  });
  const head: ContainerBuilder[] = [];
  if (card.overview)
    head.push(
      new ContainerBuilder().addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
          [
            `### ${card.title}`,
            ...card.overview,
            ...(card.notice ?? []).map((l) => `-# ${l}`),
          ].join('\n'),
        ),
      ),
    );
  else if (card.notice?.length)
    containers.push(
      new ContainerBuilder().setAccentColor(0xf0b232).addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
          (card.games.length
            ? ''
            : `### ${card.title}
`) + card.notice.join('\n'),
        ),
      ),
    );
  return {
    components: [...head, ...containers],
    flags: MessageFlags.IsComponentsV2,
  };
}

/** Telegram HTML with the same structure. */
export function renderCardTelegram(card: IHoyoCard): string {
  const parts = [`**${card.title}**`];
  for (const g of card.games) {
    const style = GAME_STYLE[g.game];
    parts.push('', `${style.emoji} **${style.name.toUpperCase()}**`);
    for (const a of g.accounts) {
      parts.push(`┌ ${accountHeader(a)}`);
      a.lines.forEach((l, k) => {
        const last = k === a.lines.length - 1;
        l.split('\n').forEach((row, r) =>
          parts.push(`${r ? (last ? '   ' : '│  ') : last ? '└' : '├'} ${row}`),
        );
      });
    }
  }
  if (card.footer) parts.push('', `-# ${card.footer}`);
  return discordToTelegramHtml(parts.join('\n'));
}

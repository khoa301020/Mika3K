import {
  ContainerBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  ThumbnailBuilder,
} from 'discord.js';
import { GAME_STYLE } from './hoyolab-card';
import {
  bannerLines,
  bannerSummary,
  IBannerStats,
  luck,
  rowTime,
} from './hoyolab-pulls.service';
import { richEscape } from './hoyolab-telegram.rich';
import type { THoyoGame } from './types/hoyolab';

export interface IPullsView {
  game: THoyoGame;
  nickname: string;
  uid: string;
  banners: IBannerStats[];
}

export const PULLS_FOOTER = '🟢 sớm · 🟡 trung bình · 🔴 soft pity';

const text = (s: string) => new TextDisplayBuilder().setContent(s);
const sep = (divider = true) =>
  new SeparatorBuilder()
    .setDivider(divider)
    .setSpacing(SeparatorSpacingSize.Small);

/** Components V2: one container per account, one section per banner. */
export function pullsDiscord(
  views: IPullsView[],
  notice?: string[],
  withTitle = true,
) {
  const containers = views.map((v, i) => {
    const style = GAME_STYLE[v.game];
    const c = new ContainerBuilder().setAccentColor(style.color);
    c.addTextDisplayComponents(
      text(
        `${i === 0 && withTitle ? '### 🎲 Lịch sử roll (6 tháng gần nhất)\n' : ''}-# ${style.emoji} ${style.name} · **${v.nickname}** · \`${v.uid}\``,
      ),
    );
    if (!v.banners.length)
      c.addTextDisplayComponents(text('Chưa có lượt roll nào.'));
    for (const b of v.banners) {
      c.addSeparatorComponents(sep());
      const icon = b.fiveStars.at(-1)?.icon;
      if (icon)
        c.addSectionComponents(
          new SectionBuilder()
            .addTextDisplayComponents(text(bannerLines(b)))
            .setThumbnailAccessory(new ThumbnailBuilder().setURL(icon)),
        );
      else c.addTextDisplayComponents(text(bannerLines(b)));
    }
    if (i === views.length - 1) {
      c.addSeparatorComponents(sep(false));
      c.addTextDisplayComponents(
        text(
          [
            ...(notice ?? []).map((n) => `-# ⚠️ ${n}`),
            `-# ${PULLS_FOOTER}`,
          ].join('\n'),
        ),
      );
    }
    return c;
  });
  return { components: containers, flags: MessageFlags.IsComponentsV2 };
}

/** Telegram rich Markdown: one heading + quote + 5★ table per banner. */
export function pullsRich(banners: IBannerStats[]): string {
  if (!banners.length) return 'Chưa có lượt roll nào.';
  return banners
    .map((b) => {
      const { pity, stats } = bannerSummary(b);
      const rows = b.fiveStars
        .slice()
        .reverse()
        .map((f) => {
          const name = richEscape(f.name);
          return `| ${luck(f.pulls, b.hardPity)} | ${f.pulls} | ${f.up === false ? name : `<u>**${name}**</u>`} | ${rowTime(f) ?? ''} |`;
        });
      const last = b.fiveStars.at(-1);
      const latest = last
        ? `Gần nhất: ${luck(last.pulls, b.hardPity)} ${last.up === false ? `${richEscape(last.name)} ❌` : `**${richEscape(last.name)}** ✅`} · ${last.pulls} pity${rowTime(last) ? ` · ${rowTime(last)}` : ''}`
        : 'Chưa có 5★';
      return [
        `### ${b.label}${b.total != null ? ` · ${b.total} lượt` : ''}`,
        `> ${[pity, stats, latest].filter(Boolean).join('<br>')}`,
        ...(rows.length
          ? [
              '',
              `<details><summary>Tất cả 5★ (${rows.length})</summary>`,
              '',
              '| | Pity | 5★ | Thời gian |',
              '|:-:|:-:|:--|:-:|',
              ...rows,
              '</details>',
            ]
          : []),
      ].join('\n');
    })
    .join('\n\n');
}

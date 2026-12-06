import { EmbedBuilder } from 'discord.js';
import { toV2 } from '../../../shared/components-v2';
import type { AiringAlert, ScheduleEntry } from './airing.logic';
import type { AiringState } from './airing.logic';

const ANILIST_COLOR = 0x02a9ff;
const MAL_ANIME_URL = (id: number) => `https://myanimelist.net/anime/${id}`;

export function showLinks(
  show: Pick<AiringState, 'siteUrl' | 'idMal'>,
): string {
  const links = [`[AniList](${show.siteUrl})`];
  if (show.idMal) links.push(`[MAL](${MAL_ANIME_URL(show.idMal)})`);
  return links.join(' · ');
}

const ts = (sec: number, style: 'F' | 'R' | 't' | 'f' = 'F') =>
  `<t:${sec}:${style}>`;

/** Embed for one alert; the cron wraps it in components v2. */
export function alertEmbed(
  show: AiringState,
  alert: AiringAlert,
): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(ANILIST_COLOR)
    .setTitle(show.title)
    .setURL(show.siteUrl);
  if (show.coverImage) embed.setThumbnail(show.coverImage);
  const total = show.totalEpisodes ? `/${show.totalEpisodes}` : '';

  switch (alert.kind) {
    case 'episode': {
      const eps =
        alert.fromEpisode < alert.episode
          ? `Tập ${alert.fromEpisode}–${alert.episode}${total}`
          : `Tập ${alert.episode}${total}`;
      const next =
        show.nextEpisode && show.nextAiringAt
          ? `\nTập ${show.nextEpisode}: ${ts(show.nextAiringAt)} (${ts(show.nextAiringAt, 'R')})`
          : '';
      embed.setDescription(
        `📺 **${eps}** đã lên sóng!${next}\n${showLinks(show)}`,
      );
      break;
    }
    case 'delay': {
      const later = alert.to > alert.from;
      embed
        .setColor(later ? 0xf0a020 : ANILIST_COLOR)
        .setDescription(
          `${later ? '⏳ Lịch chiếu bị lùi' : '⏩ Lịch chiếu được dời sớm'}: tập ${alert.episode}\n` +
            `~~${ts(alert.from)}~~ → **${ts(alert.to)}** (${ts(alert.to, 'R')})\n${showLinks(show)}`,
        );
      break;
    }
    case 'finished':
      embed
        .setColor(alert.cancelled ? 0xe04040 : 0x40c060)
        .setDescription(
          `${alert.cancelled ? '🛑 Anime đã bị huỷ' : '🏁 Mùa này đã kết thúc'}` +
            `${show.lastAiredEpisode ? ` (${show.lastAiredEpisode} tập)` : ''}. ` +
            `Đã tự bỏ theo dõi.\n${showLinks(show)}`,
        );
      break;
  }
  return embed;
}

export function alertPayload(show: AiringState, alert: AiringAlert) {
  return toV2({ embeds: [alertEmbed(show, alert)] });
}

export function followedListEmbed(
  shows: AiringState[],
  nowSec: number,
): EmbedBuilder {
  const lines = shows
    .slice()
    .sort((a, b) => (a.nextAiringAt ?? Infinity) - (b.nextAiringAt ?? Infinity))
    .map((s) => {
      const next =
        s.nextEpisode && s.nextAiringAt && s.nextAiringAt >= nowSec
          ? `tập ${s.nextEpisode} ${ts(s.nextAiringAt, 'R')}`
          : 'chưa có lịch';
      return `• [${s.title}](${s.siteUrl}) — ${next}`;
    });
  return new EmbedBuilder()
    .setColor(ANILIST_COLOR)
    .setTitle(`📋 Đang theo dõi (${shows.length})`)
    .setDescription(
      lines.join('\n').slice(0, 4000) || 'Chưa theo dõi anime nào.',
    );
}

export function scheduleEmbed(
  entries: ScheduleEntry[],
  label: string,
): EmbedBuilder {
  const lines = entries.map(
    (e) =>
      `${ts(e.airingAt, 'f')} (${ts(e.airingAt, 'R')}) — [${e.title}](${e.siteUrl}) tập ${e.episode}`,
  );
  return new EmbedBuilder()
    .setColor(ANILIST_COLOR)
    .setTitle(`🗓️ Lịch chiếu ${label}`)
    .setDescription(
      lines.join('\n').slice(0, 4000) ||
        'Không có tập nào của anime bạn theo dõi trong khoảng này.',
    );
}

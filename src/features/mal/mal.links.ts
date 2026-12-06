import type { User } from 'discord.js';
import { EmbedBuilder } from 'discord.js';
import * as C from './mal.constants';

export type MalKind = 'anime' | 'manga';

export interface IRelation {
  relation: string;
  entry: { mal_id: number; type: string; name: string; url: string }[];
}
export interface IStreaming {
  name: string;
  url: string;
}
export interface IRecommendation {
  entry: { mal_id: number; url: string; title: string };
  votes: number;
}

const DESC_LIMIT = 4000;

function base(author: User, title: string, url?: string) {
  const e = new EmbedBuilder()
    .setColor(0x2e51a2)
    .setTitle(title)
    .setAuthor({ name: author.username, iconURL: author.displayAvatarURL() })
    .setFooter({ text: 'MyAnimeList', iconURL: C.MAL_LOGO });
  if (url) e.setURL(url);
  return e;
}

/** Joins lines until the embed description would overflow. */
function fit(lines: string[], more: (n: number) => string): string {
  const out: string[] = [];
  let len = 0;
  for (let i = 0; i < lines.length; i++) {
    const tail = more(lines.length - i);
    if (len + lines[i].length + 1 + tail.length > DESC_LIMIT) {
      out.push(tail);
      break;
    }
    out.push(lines[i]);
    len += lines[i].length + 1;
  }
  return out.join('\n');
}

export function relationsEmbed(
  relations: IRelation[],
  kind: MalKind,
  malId: string,
  author: User,
): EmbedBuilder {
  const lines = relations.map(
    (r) =>
      `**${r.relation}**: ` +
      r.entry
        .map(
          (e) =>
            `[${e.name}](${e.url})${e.type !== kind ? ` (${e.type})` : ''} \`${e.mal_id}\``,
        )
        .join(', '),
  );
  return base(
    author,
    `🔗 Relations`,
    `https://myanimelist.net/${kind}/${malId}`,
  ).setDescription(fit(lines, (n) => `… và ${n} nhóm nữa`));
}

/**
 * MAL's streaming links are JustWatch click trackers (~800 chars): unwrap
 * the target in `r`, and an affiliate redirect's own `u`, when present.
 */
export function cleanStreamingUrl(url: string): string {
  try {
    const target = new URL(url).searchParams.get('r');
    if (!target) return url;
    const inner = new URL(target).searchParams.get('u');
    return inner && /^https?:\/\//.test(inner) ? inner : target;
  } catch {
    return url;
  }
}

export function streamingEmbed(
  links: IStreaming[],
  malId: string,
  author: User,
): EmbedBuilder {
  const lines = links.map((l) => `• [${l.name}](${cleanStreamingUrl(l.url)})`);
  return base(
    author,
    '📡 Xem ở đâu',
    `https://myanimelist.net/anime/${malId}`,
  ).setDescription(fit(lines, (n) => `… và ${n} dịch vụ nữa`));
}

export function recommendationsEmbed(
  recs: IRecommendation[],
  kind: MalKind,
  malId: string,
  author: User,
  max = 15,
): EmbedBuilder {
  const lines = recs
    .slice(0, max)
    .map(
      (r) =>
        `• [${r.entry.title}](${r.entry.url}) \`${r.entry.mal_id}\` — ${r.votes} lượt`,
    );
  return base(
    author,
    `💡 Gợi ý tương tự`,
    `https://myanimelist.net/${kind}/${malId}`,
  ).setDescription(fit(lines, (n) => `… và ${n} gợi ý nữa`));
}

import * as cheerio from 'cheerio';
import { IFxEmbed, SnsFetcher, SnsProvider } from '../types';

/** OpenGraph / Twitter-card tags of a fixer page. */
export interface OgMeta {
  title?: string;
  description?: string;
  siteName?: string;
  url?: string;
  images: string[];
  video?: string;
  themeColor?: number;
  pubDate?: string;
  /** Query params of the oEmbed link: fixers put stats/author there. */
  oembed: Record<string, string>;
  /** `text` of the oEmbed link: several fixers put likes/replies there. */
  oembedText?: string;
  /** Last path segment of the activity+json link (Mastodon status id). */
  statusId?: string;
}

function oembedParams($: cheerio.CheerioAPI): Record<string, string> {
  const href = $('link[type="application/json+oembed"]').attr('href');
  if (!href) return {};
  try {
    const out: Record<string, string> = {};
    new URL(href).searchParams.forEach((v, k) => {
      if (v.trim()) out[k] = v.trim();
    });
    return out;
  } catch {
    return {};
  }
}

function statusId($: cheerio.CheerioAPI): string | undefined {
  const href = $('link[type="application/activity+json"]').attr('href');
  return href?.match(/\/statuses\/([\w-]+)\/?$/)?.[1];
}

export function parseOgMeta(html: string): OgMeta {
  const $ = cheerio.load(html);
  const all = (key: string) =>
    $(`meta[property="${key}"], meta[name="${key}"]`)
      .map((_, el) => $(el).attr('content')?.trim() ?? '')
      .get()
      .filter((v) => v && v !== '0' && v !== 'undefined');
  const one = (...keys: string[]) =>
    keys.map((k) => all(k)[0]).find(Boolean) || undefined;

  const color = one('theme-color');
  const oembed = oembedParams($);
  const images = [...new Set(all('og:image'))].filter(
    (u) => !u.includes('/transparent.png'),
  );
  return {
    title: one('og:title', 'twitter:title'),
    description: one('og:description', 'twitter:description', 'description'),
    siteName: one('og:site_name'),
    url: one('og:url'),
    images,
    video: one(
      'og:video:secure_url',
      'og:video',
      'og:video:url',
      'twitter:player:stream',
    ),
    pubDate: one('og:pubdate', 'article:published_time'),
    oembed,
    oembedText: oembed.text,
    statusId: statusId($),
    themeColor: color?.startsWith('#')
      ? parseInt(color.slice(1), 16)
      : undefined,
  };
}

export interface OgProviderOptions {
  name: string;
  regex: RegExp;
  color: number;
  /** Original link → fixer link (usually a domain swap). */
  toFixUrl: (url: string) => string;
  /** Tweak the default mapping for this fixer's tag layout. */
  map?: (og: OgMeta, embed: IFxEmbed, url: string) => IFxEmbed;
  /**
   * The fixer also serves a Mastodon-style `/api/v1/statuses/:id` (FxEmbed,
   * fxTikTok): use it for stats, post time, avatar and media.
   */
  mastodonApi?: boolean;
}

/** Provider backed by a fixer site that serves OpenGraph tags to Discordbot. */
export function ogProvider(opts: OgProviderOptions): SnsProvider {
  return {
    name: opts.name,
    regex: opts.regex,
    async resolve(url: string, fetcher: SnsFetcher) {
      const fixUrl = opts.toFixUrl(url);
      const og = parseOgMeta(await fetcher.html(fixUrl));
      const embed = ogToEmbed(opts, og, url);
      if (!embed || !opts.mastodonApi || !og.statusId) return embed;
      try {
        const status = await fetcher.json(
          `${new URL(fixUrl).origin}/api/v1/statuses/${og.statusId}`,
        );
        return status?.id ? withMastodonStatus(embed, status) : embed;
      } catch {
        return embed; // extras only: the page alone is still a card
      }
    },
  };
}

/** "<b>💬 4.0K&ensp;🔁 15.9K&ensp;❤️ 210.6K</b>" → "💬 4.0K · 🔁 15.9K · ❤️ 210.6K". */
export function mastodonStats(content?: string): string | undefined {
  const bold = content?.match(/<b>([^<]*)<\/b>\s*$/)?.[1];
  if (!bold) return undefined;
  const text = cheerio.load(`<p>${bold}</p>`)('p').text();
  const parts = text.match(/\S+\s+[\d.,]+[KMB]?/g);
  return parts?.map((p) => p.replace(/\s+/, ' ')).join(' · ');
}

export function withMastodonStatus(embed: IFxEmbed, status: any): IFxEmbed {
  const media: any[] = status?.media_attachments ?? [];
  const images = media.filter((m) => m.type === 'image').map((m) => m.url);
  const displayName: string = status?.account?.display_name ?? '';
  const created = Date.parse(status?.created_at);
  return {
    ...embed,
    stats: mastodonStats(status?.content) ?? embed.stats,
    timestamp: Number.isNaN(created)
      ? embed.timestamp
      : Math.floor(created / 1000),
    thumbnail: status?.account?.avatar_static ?? embed.thumbnail,
    author: {
      ...embed.author,
      verified: embed.author.verified || /[☑✅]/.test(displayName),
    },
    // Keep the page's media (it has the playable video); add images it lacks.
    images: embed.images?.length ? embed.images : images,
  };
}

export function ogToEmbed(
  opts: Pick<OgProviderOptions, 'name' | 'color' | 'map'>,
  og: OgMeta,
  url: string,
): IFxEmbed | null {
  if (!og.title && !og.description && !og.images.length && !og.video)
    return null;
  const original = og.url?.startsWith('http') ? og.url : url;
  const embed: IFxEmbed = {
    source: opts.name.toLowerCase(),
    platform: opts.name,
    url: original,
    title: og.title ?? '',
    description: og.description ?? '',
    author: { name: og.siteName ?? opts.name, url: original },
    themeColor: og.themeColor ?? opts.color,
    images: og.images,
    videos: og.video ? [og.video] : [],
  };
  return opts.map ? opts.map(og, embed, url) : embed;
}

/** "Name (@handle)" → name + handle (falls back to the whole text). */
export function splitNameHandle(text?: string): {
  name: string;
  handle?: string;
} {
  const m = text?.match(/^(.*?)\s*\(@([^()\s]+)\)\s*$/u);
  return m ? { name: m[1], handle: m[2] } : { name: text ?? '' };
}

/** Replace the host of a URL, keeping path and query. */
export const swapHost =
  (from: RegExp, to: string) =>
  (url: string): string =>
    url.replace(/^(https?:\/\/)?/, 'https://').replace(from, to);

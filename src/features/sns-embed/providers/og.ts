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
  /** `text` of the oEmbed link: several fixers put likes/replies there. */
  oembedText?: string;
}

function oembedParam($: cheerio.CheerioAPI, key: string): string | undefined {
  const href = $('link[type="application/json+oembed"]').attr('href');
  if (!href) return undefined;
  try {
    return new URL(href).searchParams.get(key)?.trim() || undefined;
  } catch {
    return undefined;
  }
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
  const images = [...new Set(all('og:image'))].filter(
    (u) => !u.endsWith('/transparent.png'),
  );
  return {
    title: one('og:title', 'twitter:title'),
    description: one('og:description', 'twitter:description'),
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
    oembedText: oembedParam($, 'text'),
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
}

/** Provider backed by a fixer site that serves OpenGraph tags to Discordbot. */
export function ogProvider(opts: OgProviderOptions): SnsProvider {
  return {
    name: opts.name,
    regex: opts.regex,
    async resolve(url: string, fetcher: SnsFetcher) {
      const og = parseOgMeta(await fetcher.html(opts.toFixUrl(url)));
      return ogToEmbed(opts, og, url);
    },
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
  const m = text?.match(/^(.*?)\s*\(@([\w.:-]+)\)\s*$/);
  return m ? { name: m[1], handle: m[2] } : { name: text ?? '' };
}

/** Replace the host of a URL, keeping path and query. */
export const swapHost =
  (from: RegExp, to: string) =>
  (url: string): string =>
    url.replace(/^(https?:\/\/)?/, 'https://').replace(from, to);

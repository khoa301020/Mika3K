import { SnsProvider } from '../types';
import { ogProvider, parseOgMeta, splitNameHandle } from './og';
import { embedezProvider, firstOf } from './fallback';

/** fxTikTok puts at most this many slideshow images on one page (?page=n). */
export const TNKTOK_IMAGES_PER_PAGE = 4;
/** 35 is TikTok's slideshow maximum. */
const MAX_PAGES = 9;

/** vm./vt. short links: tnktok resolves them under /t/<code>. */
export const toTnktokUrl = (url: string) =>
  url.replace(
    /^(?:https?:\/\/)?(?:(vm|vt)\.|www\.|m\.)?tiktok\.com\//i,
    (_m, short?: string) =>
      short ? 'https://tnktok.com/t/' : 'https://tnktok.com/',
  );

const base = ogProvider({
  name: 'TikTok',
  color: 0xff0050,
  regex:
    /https?:\/\/(?:(?:www\.|m\.)?tiktok\.com\/(?:@[\w.-]+\/(?:video|photo)\/\d+|t\/\w+)|(?:vm|vt)\.tiktok\.com\/\w+)/i,
  toFixUrl: toTnktokUrl,
  mastodonApi: true,
  map: (og, embed) => ({
    ...embed,
    author: {
      ...embed.author,
      ...splitNameHandle(og.title ?? 'TikTok'),
    },
    title: '',
  }),
});

/**
 * fxTikTok via tnktok.com. Its JSON API (fxtiktok.com/api/v1) now sits behind
 * a JS challenge, so this reads the OpenGraph page it serves to Discordbot.
 * Photo carousels come 4 images per page, so later pages are fetched too.
 */
const Tnktok: SnsProvider = {
  ...base,
  async resolve(url, fetcher) {
    const embed = await base.resolve(url, fetcher);
    if (!embed?.images || embed.images.length < TNKTOK_IMAGES_PER_PAGE)
      return embed;
    const fixUrl = toTnktokUrl(url);
    const seen = new Set(embed.images);
    for (let page = 2; page <= MAX_PAGES; page++) {
      const sep = fixUrl.includes('?') ? '&' : '?';
      const more = parseOgMeta(
        await fetcher.html(`${fixUrl}${sep}page=${page}`).catch(() => ''),
      ).images.filter((u) => !seen.has(u));
      // The last page repeats once `page` runs past the end.
      if (!more.length) break;
      more.forEach((u) => seen.add(u));
      embed.images.push(...more);
      if (more.length < TNKTOK_IMAGES_PER_PAGE) break;
    }
    return embed;
  },
};

/** fxTikTok (tnktok), then EmbedEZ (tiktokez). */
export const TiktokProvider = firstOf(
  Tnktok,
  embedezProvider(
    'TikTok',
    0xff0050,
    base.regex,
    /(?:www\.|m\.|vm\.|vt\.)?tiktok\.com/i,
    'tiktokez.com',
  ),
);

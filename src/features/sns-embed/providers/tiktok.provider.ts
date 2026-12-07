import { IFxEmbed, SnsProvider } from '../types';
import { formatNumber } from './twitter.provider';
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

/**
 * TikWM (tikwm.com) JSON API: fetches from TikTok's Asian region, so it
 * also gets videos fxTikTok reports as unavailable (region-restricted).
 */
export function tikwmToEmbed(d: any, url: string): IFxEmbed {
  const images: string[] = d.images ?? [];
  return {
    source: 'tiktok',
    platform: 'TikTok',
    url,
    title: '',
    description: d.title ?? '',
    themeColor: 0xff0050,
    author: {
      name: d.author?.nickname || d.author?.unique_id || 'TikTok',
      handle: d.author?.unique_id,
      url: d.author?.unique_id
        ? `https://www.tiktok.com/@${d.author.unique_id}`
        : url,
    },
    thumbnail: d.author?.avatar,
    stats: [
      `❤️ ${formatNumber(d.digg_count ?? 0)}`,
      `💬 ${formatNumber(d.comment_count ?? 0)}`,
      `🔁 ${formatNumber(d.share_count ?? 0)}`,
    ].join(' · '),
    timestamp: d.create_time,
    images,
    videos: !images.length && d.play ? [d.play] : [],
    videoThumbs: !images.length && d.play ? [d.cover ?? ''] : [],
  };
}

export const TikWm: SnsProvider = {
  name: 'TikTok',
  regex: base.regex,
  async resolve(url, fetcher) {
    const res = await fetcher.json(
      `https://www.tikwm.com/api/?url=${encodeURIComponent(url)}`,
    );
    return res?.code === 0 && res.data?.id ? tikwmToEmbed(res.data, url) : null;
  },
};

/** fxTikTok (tnktok), then TikWM, then EmbedEZ (tiktokez). */
export const TiktokProvider = firstOf(
  Tnktok,
  TikWm,
  embedezProvider(
    'TikTok',
    0xff0050,
    base.regex,
    /(?:www\.|m\.|vm\.|vt\.)?tiktok\.com/i,
    'tiktokez.com',
  ),
);

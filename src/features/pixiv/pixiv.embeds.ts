import { Client } from 'discord.js';
import {
  MEDIA_GALLERY_MAX_ITEMS,
  V2TopLevelComponent,
} from '../../shared/components-v2';
import { formatNumber } from '../sns-embed/providers/twitter.provider';
import { parseOgMeta } from '../sns-embed/providers/og';
import { FxSnsMessage } from '../sns-embed/sns-embed.embeds';
import { IFxEmbed } from '../sns-embed/types';
import { PixivConstants } from './pixiv.constants';
import type { IPixivIllust, IPixivPage } from './types';

export const toPixivProxy = (url: string) =>
  url.replace(PixivConstants.PIXIV_IMG_DOMAIN, PixivConstants.PROXY_IMG_DOMAIN);

/** Image URLs of every page (proxied), falling back to the cover. */
export function pixivImageUrls(
  illust: IPixivIllust,
  pages: IPixivPage[] = [],
): string[] {
  const urls = pages.length
    ? pages.map((p) => p.urls.regular ?? p.urls.original)
    : [illust.urls.regular ?? illust.urls.original];
  return urls.filter((u): u is string => Boolean(u)).map(toPixivProxy);
}

/**
 * Every page of a work from its phixiv page: og:image is page 1
 * (`..._p0_master1200.jpg`); the others differ only in the page number.
 * Used for login-only (R-18) works, whose image URLs pixiv's API hides.
 */
export function phixivPageUrls(html: string, pageCount: number): string[] {
  const [og] = parseOgMeta(html).images;
  if (!og) return [];
  // Only the image path is taken from phixiv: Telegram fails to fetch some
  // of phixiv's images (WEBPAGE_CURL_FAILED), the pximg proxy serves them.
  const first = og.replace(
    /^https?:\/\/(?:www\.)?phixiv\.net\/i\//,
    `https://${PixivConstants.PROXY_IMG_DOMAIN}/`,
  );
  if (!first.includes('_p0_')) return [first];
  return Array.from({ length: Math.max(1, pageCount) }, (_, i) =>
    first.replace('_p0_', `_p${i}_`),
  );
}

/** pixiv captions are HTML (<br />, links, entities): plain text. */
export function captionText(html?: string): string {
  return (html ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();
}

/** Illust in the shared SNS card shape (same layout as tweets). */
export function pixivCard(illust: IPixivIllust): IFxEmbed {
  const restrict =
    illust.xRestrict === 2
      ? '🔞 R-18G'
      : illust.xRestrict === 1
        ? '🔞 R-18'
        : '';
  const tags = illust.tags.tags.map((t) => t.translation?.en ?? t.tag);
  return {
    source: 'pixiv',
    platform: 'Pixiv',
    url: PixivConstants.PIXIV_ILLUST_URL + illust.illustId,
    themeColor: PixivConstants.PIXIV_EMBED_COLOR,
    author: {
      name: illust.userName.slice(0, PixivConstants.EMBED_AUTHOR_NAME_LIMIT),
      handle: illust.userAccount || undefined,
      url: PixivConstants.PIXIV_USER_URL + illust.userId,
    },
    title: illust.illustTitle.slice(0, PixivConstants.EMBED_TITLE_LIMIT),
    tags,
    description: [restrict, captionText(illust.illustComment)]
      .filter(Boolean)
      .join('\n')
      .slice(0, PixivConstants.EMBED_DESCRIPTION_LIMIT),
    stats: [
      `👁️ ${formatNumber(illust.viewCount)}`,
      `❤️ ${formatNumber(illust.likeCount)}`,
      `🔖 ${formatNumber(illust.bookmarkCount)}`,
      `💬 ${formatNumber(illust.commentCount)}`,
      illust.pageCount > 1 ? `🖼️ ${illust.pageCount}` : '',
    ]
      .filter(Boolean)
      .join(' · '),
    timestamp: Math.floor(new Date(illust.createDate).getTime() / 1000),
    nsfw: illust.xRestrict !== PixivConstants.PIXIV_SAFE_VALUE,
  };
}

/**
 * Components-v2 card for an illust: up to 10 pages in a media gallery.
 * `hideMedia` drops the images (NSFW work in a SFW channel).
 */
export const PixivIllustMessage = (
  illust: IPixivIllust,
  pages: IPixivPage[],
  {
    client,
    hideMedia = false,
    images: given,
  }: { client?: Client; hideMedia?: boolean; images?: string[] } = {},
): V2TopLevelComponent[] => {
  const card = pixivCard(illust);
  const images = hideMedia
    ? []
    : (given ?? pixivImageUrls(illust, pages)).slice(
        0,
        MEDIA_GALLERY_MAX_ITEMS,
      );
  return FxSnsMessage({ ...card, images }, client, {
    warning: hideMedia
      ? '🔞 NSFW work: images are only shown in NSFW channels.'
      : undefined,
  });
};

/**
 * Fallback when pixiv's API refuses (login-only R-18 works, outages): the
 * phixiv artwork page. Only the first image and no stats or rating, so the
 * work is treated as NSFW (the API mostly refuses R-18 works).
 */
export function phixivCard(html: string, illustId: string): IFxEmbed | null {
  const og = parseOgMeta(html);
  if (!og.title && !og.images.length) return null;
  const m = og.title?.match(/^(.*) by \(@(.+)\)$/);
  const url = PixivConstants.PIXIV_ILLUST_URL + illustId;
  return {
    source: 'pixiv',
    platform: 'Pixiv (phixiv)',
    url,
    themeColor: PixivConstants.PIXIV_EMBED_COLOR,
    author: { name: m?.[2] ?? 'pixiv', url },
    title: m?.[1] ?? og.title ?? '',
    description: og.description ?? '',
    images: og.images,
    nsfw: true,
  };
}

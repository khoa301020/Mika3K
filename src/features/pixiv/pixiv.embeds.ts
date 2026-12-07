import { Client } from 'discord.js';
import {
  MEDIA_GALLERY_MAX_ITEMS,
  V2TopLevelComponent,
} from '../../shared/components-v2';
import { formatNumber } from '../sns-embed/providers/twitter.provider';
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

/** Illust in the shared SNS card shape (same layout as tweets). */
export function pixivCard(illust: IPixivIllust): IFxEmbed {
  const restrict =
    illust.xRestrict === 2
      ? '🔞 R-18G'
      : illust.xRestrict === 1
        ? '🔞 R-18'
        : '';
  const tags = illust.tags.tags
    .map((t) => `#${t.translation?.en ?? t.tag}`)
    .join('　');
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
    description: [restrict, tags]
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
  { client, hideMedia = false }: { client?: Client; hideMedia?: boolean } = {},
): V2TopLevelComponent[] => {
  const card = pixivCard(illust);
  const images = hideMedia
    ? []
    : pixivImageUrls(illust, pages).slice(0, MEDIA_GALLERY_MAX_ITEMS);
  return FxSnsMessage({ ...card, images }, client, {
    warning: hideMedia
      ? '🔞 NSFW work: images are only shown in NSFW channels.'
      : undefined,
  });
};

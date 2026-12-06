import { APIEmbed, Client } from 'discord.js';
import {
  embedToContainer,
  MEDIA_GALLERY_MAX_ITEMS,
  TextBudget,
  V2TopLevelComponent,
} from '../../shared/components-v2';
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

export function pixivEmbed(illust: IPixivIllust, client?: Client): APIEmbed {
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
    color: PixivConstants.PIXIV_EMBED_COLOR,
    url: PixivConstants.PIXIV_ILLUST_URL + illust.illustId,
    author: {
      name: illust.userName.slice(0, PixivConstants.EMBED_AUTHOR_NAME_LIMIT),
      url: PixivConstants.PIXIV_USER_URL + illust.userId,
    },
    title: illust.illustTitle.slice(0, PixivConstants.EMBED_TITLE_LIMIT),
    description: [restrict, tags]
      .filter(Boolean)
      .join('\n')
      .slice(0, PixivConstants.EMBED_DESCRIPTION_LIMIT),
    fields: [
      { name: 'Views', value: String(illust.viewCount), inline: true },
      { name: 'Bookmarks', value: String(illust.bookmarkCount), inline: true },
      { name: 'Comments', value: String(illust.commentCount), inline: true },
    ],
    timestamp: new Date(illust.createDate).toISOString(),
    footer: {
      text: `${client?.user?.displayName || 'Mika3K'}・Pixiv`,
      icon_url: PixivConstants.PIXIV_LOGO,
    },
  };
}

/**
 * Components-v2 card for an illust: metadata plus up to 10 pages in a media
 * gallery. `hideMedia` drops the images (NSFW work in a SFW channel).
 */
export const PixivIllustMessage = (
  illust: IPixivIllust,
  pages: IPixivPage[],
  { client, hideMedia = false }: { client?: Client; hideMedia?: boolean } = {},
): V2TopLevelComponent[] => {
  const embed = pixivEmbed(illust, client);
  const imageUrls = hideMedia ? [] : pixivImageUrls(illust, pages);
  const shown = imageUrls.slice(0, MEDIA_GALLERY_MAX_ITEMS);
  const total = Math.max(illust.pageCount, imageUrls.length);
  if (!hideMedia && total > shown.length && embed.footer)
    embed.footer.text += ` · +${total - shown.length} more`;
  if (hideMedia)
    embed.description =
      `🔞 NSFW work: images are only shown in NSFW channels.\n${embed.description ?? ''}`.trim();

  return [embedToContainer(embed, { budget: new TextBudget(), images: shown })];
};

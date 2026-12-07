import { ogProvider, swapHost } from './og';
import { embedezProvider, firstOf } from './fallback';

/** fxbilibili (seriaati). og:title = "uploader - title", site_name = stats. */
const FxBilibili = ogProvider({
  name: 'Bilibili',
  color: 0x00a1d6,
  regex:
    /https?:\/\/(?:(?:www\.|m\.)?bilibili\.com\/video\/\w+|b23\.tv\/\w+)[^\s<>]*/i,
  toFixUrl: (url) =>
    url.includes('b23.tv')
      ? swapHost(/b23\.tv/i, 'fxbilibili.seria.moe/b23')(url)
      : swapHost(/(?:www\.|m\.)?bilibili\.com/i, 'fxbilibili.seria.moe')(url),
  map: (og, embed, url) => {
    const [uploader, ...rest] = (og.title ?? '').split(' - ');
    const hasUploader = rest.length > 0;
    return {
      ...embed,
      // og:url points back at the fixer; keep the user's link.
      url,
      author: {
        name: hasUploader ? uploader : 'Bilibili',
        url,
      },
      title: hasUploader ? rest.join(' - ') : (og.title ?? ''),
      description: og.description ?? '',
      stats: og.siteName?.replace(/ (?=[👍🪙⭐])/gu, ' · '),
    };
  },
});

const BILI_HOST = /(?:www\.|m\.)?bilibili\.com/i;

/** BiliFix (vxbilibili.com): title and video, no uploader or stats. */
const VxBilibili = ogProvider({
  name: 'Bilibili',
  color: 0x00a1d6,
  regex: FxBilibili.regex,
  toFixUrl: (url) =>
    url.includes('b23.tv')
      ? swapHost(/b23\.tv/i, 'vxb23.tv')(url)
      : swapHost(BILI_HOST, 'vxbilibili.com')(url),
  map: (_og, embed, url) => ({
    ...embed,
    url,
    author: { name: 'Bilibili', url },
  }),
});

/** fxbilibili, then BiliFix, then EmbedEZ. */
export const BilibiliProvider = firstOf(
  FxBilibili,
  VxBilibili,
  embedezProvider(
    'Bilibili',
    0x00a1d6,
    FxBilibili.regex,
    BILI_HOST,
    'bilibiliez.com',
  ),
);

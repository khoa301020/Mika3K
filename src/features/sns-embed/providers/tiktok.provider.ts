import { ogProvider } from './og';

/**
 * fxTikTok via tnktok.com. Its JSON API (fxtiktok.com/api/v1) now sits behind
 * a JS challenge, so this reads the OpenGraph page it serves to Discordbot
 * instead; short links (vm./vt./t/) resolve on their side.
 */
export const TiktokProvider = ogProvider({
  name: 'TikTok',
  color: 0xff0050,
  regex:
    /https?:\/\/(?:(?:www\.|m\.)?tiktok\.com\/(?:@[\w.-]+\/(?:video|photo)\/\d+|t\/\w+)|(?:vm|vt)\.tiktok\.com\/\w+)/i,
  toFixUrl: (url) =>
    // vm./vt. short links: tnktok resolves them under /t/<code>.
    url.replace(
      /^(?:https?:\/\/)?(?:(vm|vt)\.|www\.|m\.)?tiktok\.com\//i,
      (_m, short?: string) =>
        short ? 'https://tnktok.com/t/' : 'https://tnktok.com/',
    ),
  map: (og, embed) => ({
    ...embed,
    author: { ...embed.author, name: og.title ?? 'TikTok' },
    title: '',
  }),
});

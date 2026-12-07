import dayjs from 'dayjs';
import { ogProvider, swapHost } from './og';

/** fxhoyo. site_name = "HoYoLAB · <game>", title/description = the post. */
export const HoyolabProvider = ogProvider({
  name: 'HoYoLAB',
  color: 0x6fa2f7,
  regex:
    /https?:\/\/(?:(?:www\.|m\.)?hoyolab\.com\/(?:#\/)?article(?:_pre)?\/[\w-]+|(?:[\w-]+\.)?hoyo\.link\/[\w-]+)/i,
  toFixUrl: (url) =>
    swapHost(
      /(?:www\.|m\.)?hoyolab\.com(?:\/#)?|(?:[\w-]+\.)?hoyo\.link/i,
      'hoyo.studiobutter.io.vn',
    )(url),
  map: (og, embed) => ({
    ...embed,
    platform: og.siteName ?? 'HoYoLAB',
    // The oEmbed link names the real poster; site_name only has the game.
    author: {
      name: og.oembed.author_name ?? og.siteName?.split(' · ')[1] ?? 'HoYoLAB',
      url: og.oembed.author_url ?? embed.url,
    },
    timestamp: og.pubDate ? dayjs(og.pubDate).unix() : undefined,
  }),
});

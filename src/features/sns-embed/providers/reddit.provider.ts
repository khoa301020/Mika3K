import { ogProvider, swapHost } from './og';

/** vxReddit (dylanpdx/vxReddit). site_name = "u/x on r/y - ⬆️ n | 💬 n". */
export const RedditProvider = ogProvider({
  name: 'Reddit',
  color: 0xff4500,
  regex:
    /https?:\/\/(?:www\.|old\.|new\.)?reddit\.com\/(?:r|u|user)\/[\w-]+\/(?:comments|s)\/\w+(?:\/[^\s<>]*)?/i,
  toFixUrl: swapHost(/(?:www\.|old\.|new\.)?reddit\.com/i, 'vxreddit.com'),
  map: (og, embed) => {
    const [who, stats] = (og.siteName ?? '').split(' - ');
    return {
      ...embed,
      author: { ...embed.author, name: who || 'Reddit' },
      // og:title is just "vxReddit"; the post title is the description.
      title: og.description ?? '',
      description: '',
      stats: stats?.replace(' | ', ' · '),
    };
  },
});

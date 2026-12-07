import { IFxAuthor } from '../types';
import { ogProvider, swapHost } from './og';
import { embedezProvider, firstOf } from './fallback';

/** "u/name on r/sub" → user link + subreddit link (not the post link twice). */
export function redditAuthor(text?: string): IFxAuthor | undefined {
  const m = text?.trim().match(/^u\/([\w-]+) on r\/([\w-]+)$/);
  if (!m) return undefined;
  return {
    name: `u/${m[1]}`,
    url: `https://www.reddit.com/user/${m[1]}`,
    context: { text: `r/${m[2]}`, url: `https://www.reddit.com/r/${m[2]}` },
  };
}

/** vxReddit (dylanpdx/vxReddit). site_name = "u/x on r/y - ⬆️ n | 💬 n". */
const VxReddit = ogProvider({
  name: 'Reddit',
  color: 0xff4500,
  regex:
    /https?:\/\/(?:www\.|old\.|new\.)?reddit\.com\/(?:r|u|user)\/[\w-]+\/(?:comments|s)\/\w+(?:\/[^\s<>]*)?/i,
  toFixUrl: swapHost(/(?:www\.|old\.|new\.)?reddit\.com/i, 'vxreddit.com'),
  map: (og, embed) => {
    const [who, stats] = (og.siteName ?? '').split(' - ');
    // Usually og:title = post title, og:description = body. Some posts come
    // back with og:title "vxReddit" and the post title as the description.
    const placeholder = !og.title || og.title === 'vxReddit';
    return {
      ...embed,
      author: redditAuthor(who) ?? { ...embed.author, name: 'Reddit' },
      title: placeholder ? (og.description ?? '') : og.title!,
      description: placeholder ? '' : (og.description ?? ''),
      stats: stats?.replace(' | ', ' · '),
    };
  },
});

/** redditez: description = "Posted in r/x by u/y · <title>". */
const RedditEz = embedezProvider(
  'Reddit',
  0xff4500,
  VxReddit.regex,
  /(?:www\.|old\.|new\.)?reddit\.com/i,
  'redditez.com',
);
const RedditEzMapped = {
  ...RedditEz,
  async resolve(url: string, fetcher: Parameters<typeof RedditEz.resolve>[1]) {
    const e = await RedditEz.resolve(url, fetcher);
    const m = e?.description.match(
      /^Posted in (r\/\S+) by (u\/\S+) · ([\s\S]*)$/,
    );
    return e && m
      ? {
          ...e,
          author: redditAuthor(`${m[2]} on ${m[1]}`) ?? { name: 'Reddit', url },
          title: m[3],
          description: '',
        }
      : e;
  },
};

/** vxReddit, then EmbedEZ. */
export const RedditProvider = firstOf(VxReddit, RedditEzMapped);

import dayjs from 'dayjs';
import { firstOf } from './fallback';
import { ogProvider, splitNameHandle, swapHost } from './og';

const THREADS_REGEX =
  /https?:\/\/(?:www\.)?threads\.(?:net|com)\/(?:@[\w.]+\/post\/[\w-]+|share\/\w+)/i;
const THREADS_HOST = /(?:www\.)?threads\.(?:net|com)/i;

/**
 * fzthreads: og:title = "Real Name (@handle)", oEmbed link has the avatar
 * (authorIcon) and stats ("❤️ 12,294   💬 2,109   🔄 651   ✈️ 0").
 */
const FzThreads = ogProvider({
  name: 'Threads',
  color: 0x101010,
  regex: THREADS_REGEX,
  toFixUrl: swapHost(THREADS_HOST, 'fzthreads.com'),
  map: (og, embed) => ({
    ...embed,
    author: { ...embed.author, ...splitNameHandle(og.title ?? 'Threads') },
    title: '',
    // description = "<post text>\n\n❤️ n   💬 n   ..."; stats go on their own line.
    description: og.oembedText
      ? (og.description ?? '').replace(/\s*❤️[^\n]*$/u, '').trim()
      : (og.description ?? ''),
    thumbnail: og.oembed.authorIcon,
    timestamp: og.pubDate ? dayjs(og.pubDate).unix() : undefined,
    stats: og.oembedText
      ?.trim()
      .split(/\s{2,}/)
      .join(' · '),
  }),
});

/** FixThreads (seriaati): only "@user on Threads" and likes/replies. */
const FixThreads = ogProvider({
  name: 'Threads',
  color: 0x101010,
  regex: THREADS_REGEX,
  toFixUrl: swapHost(THREADS_HOST, 'fixthreads.seria.moe'),
  map: (og, embed) => {
    const handle = og.title?.match(/^@([\w.]+) on Threads$/)?.[1];
    return {
      ...embed,
      author: {
        ...embed.author,
        name: handle ?? og.title ?? 'Threads',
        handle,
      },
      title: '',
      description: og.description ?? og.siteName ?? '',
      // oEmbed text = "❤️ 12,294 likes | 💬 2,109"
      stats: og.oembedText?.replace(/ likes?/, '').replace(' | ', ' · '),
    };
  },
});

/** fzthreads for the real name; FixThreads if it is down. */
export const ThreadsProvider = firstOf(FzThreads, FixThreads);

import { ogProvider, swapHost } from './og';

/** FixThreads (seriaati host). og:title = "@user on Threads", site_name = text. */
export const ThreadsProvider = ogProvider({
  name: 'Threads',
  color: 0x101010,
  regex:
    /https?:\/\/(?:www\.)?threads\.(?:net|com)\/(?:@[\w.]+\/post\/[\w-]+|share\/\w+)/i,
  toFixUrl: swapHost(/(?:www\.)?threads\.(?:net|com)/i, 'fixthreads.seria.moe'),
  map: (og, embed) => ({
    ...embed,
    author: {
      ...embed.author,
      ...(og.title?.match(/^@([\w.]+) on Threads$/)
        ? { name: og.title.slice(1, -11), handle: og.title.slice(1, -11) }
        : { name: og.title ?? 'Threads' }),
    },
    title: '',
    description: og.description ?? og.siteName ?? '',
    // oEmbed text = "❤️ 12,294 likes | 💬 2,109"
    stats: og.oembedText?.replace(/ likes?/, '').replace(' | ', ' · '),
  }),
});

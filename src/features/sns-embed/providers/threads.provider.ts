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
    author: { ...embed.author, name: og.title ?? 'Threads' },
    title: '',
    description: og.description ?? og.siteName ?? '',
  }),
});

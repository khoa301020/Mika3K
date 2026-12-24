import dayjs from 'dayjs';
import { SnsProvider } from '../types';
import { firstOf } from './fallback';
import { ogProvider, splitNameHandle, swapHost } from './og';

const THREADS_REGEX =
  /https?:\/\/(?:www\.)?threads\.(?:net|com)\/(?:@[\w.]+\/post\/[\w-]+|share\/\w+)/i;
/**
 * Profile pictures (Instagram CDN "t51.*-19/" paths, 150px): fixers put the
 * avatar in og:image when they could not get the post's media (videos). Never
 * show one as the post's media.
 */
const isAvatar = (u: string) => /\/t51\.\d+-19\/|_s150x150/.test(u);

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

/**
 * Drops avatars from the media. A text-only post (no picture at all) is still
 * a card. When the avatar was the only picture, the fixer may have missed a
 * video, so the post is marked `skip`.
 */
const withoutAvatars = (p: SnsProvider): SnsProvider => ({
  ...p,
  resolve: async (url, fetcher) => {
    const e = await p.resolve(url, fetcher);
    if (!e) return null;
    const all = e.images ?? [];
    const images = all.filter((u) => !isAvatar(u));
    const hasMedia = images.length > 0 || Boolean(e.videos?.length);
    return { ...e, images, skip: all.length > 0 && !hasMedia };
  },
});

/** fzthreads for the real name; FixThreads if it is down. */
export const ThreadsProvider = firstOf(
  withoutAvatars(FzThreads),
  withoutAvatars(FixThreads),
);

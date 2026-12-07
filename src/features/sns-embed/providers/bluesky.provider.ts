import { ogProvider, splitNameHandle, swapHost } from './og';
import { firstOf } from './fallback';

/** FxEmbed's Bluesky host (fxbsky.app). og:title = "Name (@handle)". */
const FxBsky = ogProvider({
  name: 'Bluesky',
  color: 0x1185fe,
  regex: /https?:\/\/(?:www\.)?bsky\.app\/profile\/[\w.:-]+\/post\/\w+/i,
  toFixUrl: swapHost(/(?:www\.)?bsky\.app/i, 'fxbsky.app'),
  mastodonApi: true,
  map: (og, embed) => ({
    ...embed,
    author: {
      ...embed.author,
      ...splitNameHandle(og.title ?? 'Bluesky'),
    },
    title: '',
    // oEmbed text = "💬 4.0K   🔁 15.9K   ❤️ 210.6K" (used if the API call fails)
    stats: og.oembedText
      ?.trim()
      .split(/\s{2,}/)
      .join(' · '),
  }),
});

/** VixBluesky (bskx.app): name, handle, text, post time. */
const VixBluesky = ogProvider({
  name: 'Bluesky',
  color: 0x1185fe,
  regex: FxBsky.regex,
  toFixUrl: swapHost(/(?:www\.)?bsky\.app/i, 'bskx.app'),
  map: (og, embed) => ({
    ...embed,
    author: { ...embed.author, ...splitNameHandle(og.title ?? 'Bluesky') },
    title: '',
    timestamp: og.pubDate
      ? Math.floor(Date.parse(og.pubDate) / 1000)
      : undefined,
  }),
});

/** FxEmbed, then VixBluesky. */
export const BlueskyProvider = firstOf(FxBsky, VixBluesky);

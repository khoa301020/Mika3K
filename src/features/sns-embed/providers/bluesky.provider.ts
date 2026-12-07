import { ogProvider, splitNameHandle, swapHost } from './og';

/** FxEmbed's Bluesky host (fxbsky.app). og:title = "Name (@handle)". */
export const BlueskyProvider = ogProvider({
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

import dayjs from 'dayjs';
import { IFxEmbed, SnsProvider } from '../types';
import { firstOf } from './fallback';

export const TWITTER_LOGO =
  'https://abs.twimg.com/responsive-web/client-web/icon-ios.77d25eba.png';
const TWITTER_COLOR = 0x1da1f2;
/** Paths on x.com that are not user profiles (/i/status/<id> is a post). */
const RESERVED = [
  'i',
  'home',
  'search',
  'explore',
  'settings',
  'messages',
  'notifications',
  'intent',
  'share',
  'hashtag',
  'compose',
  'login',
  'signup',
  'tos',
  'privacy',
];
/** Reserved paths do not match at all, so they are never treated as posts. */
const TWITTER_REGEX = new RegExp(
  String.raw`https?:\/\/(?:www\.|mobile\.)?(?:twitter|x|fxtwitter|vxtwitter|fixupx|fixvx)\.com\/` +
    String.raw`(?!(?:${RESERVED.join('|')})\b(?!\/status\/\d))` +
    String.raw`(\w{1,15})(?:\/status\/(\d+))?`,
  'i',
);

export function formatNumber(num: number): string {
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
  return num.toString();
}

/** FxEmbed JSON API (api.fxtwitter.com): tweets and profiles. */
const FxTwitter: SnsProvider = {
  name: 'Twitter',
  regex: TWITTER_REGEX,
  async resolve(url, fetcher) {
    const [, user, tweetId] = url.match(this.regex) ?? [];
    if (!user) return null;
    const res = await fetcher.json(
      `https://api.fxtwitter.com/${user}${tweetId ? `/status/${tweetId}` : ''}`,
    );
    if (tweetId) return res?.tweet ? tweetToEmbed(res.tweet) : null;
    return res?.user ? userToEmbed(res.user) : null;
  },
};

/** BetterTwitFix JSON API (api.vxtwitter.com): tweets only. */
const VxTwitter: SnsProvider = {
  name: 'Twitter',
  regex: FxTwitter.regex,
  async resolve(url, fetcher) {
    const [, user, tweetId] = url.match(this.regex) ?? [];
    if (!user || !tweetId) return null;
    const res = await fetcher.json(
      `https://api.vxtwitter.com/${user}/status/${tweetId}`,
    );
    return res?.tweetID ? vxTweetToEmbed(res) : null;
  },
};

/** FxEmbed first (richer, has profiles), then BetterTwitFix. */
export const TwitterProvider = firstOf(FxTwitter, VxTwitter);

export function vxTweetToEmbed(data: any): IFxEmbed {
  const media: any[] = data.media_extended ?? [];
  const profile = `https://x.com/${data.user_screen_name}`;
  let description = data.text ?? '';
  if (data.qrtURL)
    description += `

> **[Quoting](${data.qrtURL})**`;
  return {
    source: 'twitter',
    platform: '𝕏',
    url: (data.tweetURL ?? '').replace('://twitter.com', '://x.com'),
    title: '',
    description,
    author: {
      name: data.user_name,
      handle: data.user_screen_name,
      url: profile,
    },
    thumbnail: data.user_profile_image_url || TWITTER_LOGO,
    stats: [
      `💬 ${formatNumber(data.replies ?? 0)}`,
      `🔁 ${formatNumber(data.retweets ?? 0)}`,
      `❤️ ${formatNumber(data.likes ?? 0)}`,
    ].join(' · '),
    timestamp: data.date_epoch,
    images: media.filter((m) => m.type === 'image').map((m) => m.url),
    videos: media
      .filter((m) => m.type === 'video' || m.type === 'gif')
      .map((m) => m.url),
    videoThumbs: media
      .filter((m) => m.type === 'video' || m.type === 'gif')
      .map((m) => m.thumbnail_url ?? ''),
    themeColor: TWITTER_COLOR,
    icon: TWITTER_LOGO,
    nsfw: data.possibly_sensitive === true,
  };
}

export function tweetToEmbed(data: any): IFxEmbed {
  let description = '';
  if (data.replying_to) {
    description += `> **[Replying](https://x.com/${data.replying_to}/status/${data.replying_to_status}) to:** [@${data.replying_to}](https://x.com/${data.replying_to})\n\n`;
  }
  description += `${data.text ?? ''}`;
  if (data.quote) {
    description +=
      `\n\n> **[Quoting](${data.quote.url}) ` +
      `from [@${data.quote.author.screen_name}](https://x.com/${data.quote.author.screen_name})**\n` +
      `${(data.quote.text ?? '')
        .split('\n')
        .map((line: string) => `> ${line}`)
        .join('\n')}`;
  }
  const all: any[] = data.media?.all ?? [];
  return {
    source: 'twitter',
    url: data.url,
    title: '',
    stats: [
      `💬 ${formatNumber(data.replies ?? 0)}`,
      `🔁 ${formatNumber(data.retweets ?? 0)}`,
      `❤️ ${formatNumber(data.likes ?? 0)}`,
      data.views ? `👁️ ${formatNumber(data.views)}` : '',
    ]
      .filter(Boolean)
      .join(' · '),
    timestamp: data.created_timestamp,
    platform: '𝕏',
    author: {
      name: data.author.name,
      handle: data.author.screen_name,
      url: data.author.url,
      verified: Boolean(data.author.verification?.verified),
    },
    thumbnail: data.author.avatar_url || TWITTER_LOGO,
    description,
    images: all.filter((m) => m.type === 'photo').map((m) => m.url),
    videos: all
      .filter((m) => m.type === 'video' || m.type === 'gif')
      .map((m) => m.url),
    videoThumbs: all
      .filter((m) => m.type === 'video' || m.type === 'gif')
      .map((m) => m.thumbnail_url ?? ''),
    themeColor: TWITTER_COLOR,
    icon: TWITTER_LOGO,
    nsfw: data.possibly_sensitive === true,
  };
}

export function userToEmbed(data: any): IFxEmbed {
  return {
    source: 'twitter',
    url: data.url,
    title: '',
    platform: '𝕏',
    stats: `📅 Joined <t:${dayjs(data.joined).unix()}:D>`,
    thumbnail: data.avatar_url || TWITTER_LOGO,
    images: data.banner_url ? [data.banner_url] : [],
    author: {
      name: `${data.name}${data.protected ? ' 🔒' : ''}`,
      handle: data.screen_name,
      url: data.url,
      verified: Boolean(data.verification?.verified),
    },
    description:
      (data.description ?? '') +
      `${data.website ? `\n> Website: [${data.website.display_url}](${data.website.url})` : ''}` +
      `${data.location ? `\n> Location: ${data.location}` : ''}`,
    fields: [
      ['User ID', data.id],
      ['Tweets', data.tweets],
      ['Likes', data.likes],
      ['Followers', data.followers],
      ['Following', data.following],
      ['Media', data.media_count],
    ].map(([name, value]) => ({
      name: String(name),
      value: String(value ?? 0),
      inline: true,
    })),
    themeColor: TWITTER_COLOR,
    icon: TWITTER_LOGO,
  };
}

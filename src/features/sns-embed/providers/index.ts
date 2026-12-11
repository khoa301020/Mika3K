import { SnsProvider } from '../types';
import { BilibiliProvider } from './bilibili.provider';
import { BlueskyProvider } from './bluesky.provider';
import { FacebookProvider } from './facebook.provider';
import { HoyolabProvider } from './hoyolab.provider';
import { InstagramProvider } from './instagram.provider';
import { RedditProvider } from './reddit.provider';
import { ThreadsProvider } from './threads.provider';
import { TiktokProvider } from './tiktok.provider';
import { TwitterProvider } from './twitter.provider';

/**
 * Every supported platform. To add one: write `<name>.provider.ts` (usually
 * `ogProvider({ name, color, regex, toFixUrl })`) and list it here.
 * Instagram goes through uuinstagram, one of the InstaFix instances still up.
 */
export const SNS_PROVIDERS: SnsProvider[] = [
  TwitterProvider,
  TiktokProvider,
  RedditProvider,
  BlueskyProvider,
  BilibiliProvider,
  ThreadsProvider,
  HoyolabProvider,
  FacebookProvider,
  InstagramProvider,
];

export interface SnsLink {
  provider: SnsProvider;
  url: string;
}

/** Links in `text` that a provider handles, in order, without duplicates. */
export function findSnsLinks(
  text: string,
  providers: SnsProvider[] = SNS_PROVIDERS,
): SnsLink[] {
  // Links wrapped in <...> are ones the user chose not to embed.
  const clean = text.replace(/<https?:\/\/[^>\s]+>/g, ' ');
  const found: Array<SnsLink & { index: number }> = [];
  for (const provider of providers) {
    const re = new RegExp(provider.regex.source, provider.regex.flags + 'g');
    for (const m of clean.matchAll(re)) {
      found.push({ provider, url: m[0], index: m.index ?? 0 });
    }
  }
  const seen = new Set<string>();
  return found
    .sort((a, b) => a.index - b.index)
    .filter(({ url }) => !seen.has(url) && seen.add(url))
    .map(({ provider, url }) => ({ provider, url }));
}

export * from './og';

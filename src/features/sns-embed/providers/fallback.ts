import { Logger } from '@nestjs/common';
import { IFxEmbed, SnsProvider } from '../types';
import { ogProvider, splitNameHandle, swapHost } from './og';

const logger = new Logger('SnsFallback');

/**
 * Fixer pages for a post that is gone, private or behind a login still
 * carry OpenGraph tags ("Threads • Log in", "Video Not Found",
 * "HoYoLAB Fetch Error"). Those are not the post: try the next backend.
 */
const ERROR_PAGE =
  /^(?:threads\s*[•·]\s*log in|log in or sign up to view|video not found|error|not found|.*fetch error|page not found|404 not found)$/i;
export const isErrorPage = (data: IFxEmbed): boolean =>
  ERROR_PAGE.test((data.title ?? '').trim()) ||
  ERROR_PAGE.test((data.author?.name ?? '').trim());

/**
 * Try each backend in order; the first non-null result wins. A backend that
 * throws or finds nothing hands over to the next one; so does one that wants
 * the post skipped, whose answer is kept in case no other does better. Name
 * and regex come from the first (primary) backend.
 */
export function firstOf(...backends: SnsProvider[]): SnsProvider {
  const [primary] = backends;
  return {
    name: primary.name,
    regex: primary.regex,
    async resolve(url, fetcher) {
      let skipped: IFxEmbed | null = null;
      for (const [i, backend] of backends.entries()) {
        try {
          const data = await backend.resolve(url, fetcher);
          if (data && !isErrorPage(data)) {
            if (!data.skip) return data;
            skipped ??= data;
          } else if (data)
            logger.debug(`${primary.name} backend #${i + 1}: error page`);
        } catch (err) {
          logger.debug(
            `${primary.name} backend #${i + 1} failed: ${(err as Error).message}`,
          );
        }
      }
      return skipped;
    },
  };
}

/**
 * EmbedEZ (embedez.com family: tiktokez, redditez, bilibiliez, ...): one
 * service for many platforms, used as the last resort. og:title is
 * "Name (@handle)" and og:url points at embedez, so keep the user's link.
 */
export const embedezProvider = (
  name: string,
  color: number,
  regex: RegExp,
  from: RegExp,
  host: string,
) =>
  ogProvider({
    name,
    color,
    regex,
    toFixUrl: swapHost(from, host),
    map: (og, embed, url) => ({
      ...embed,
      url,
      author: { ...splitNameHandle(og.title ?? name), url },
      title: '',
      themeColor: color,
    }),
  });

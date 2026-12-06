import { Injectable, Logger } from '@nestjs/common';
import { AppHttpService } from '../../../shared/http';
import type { AnilistMedia } from './anilist.types';

export const ANILIST_GRAPHQL = 'https://graphql.anilist.co';
/** AniList caps `perPage` at 50. */
export const ANILIST_BATCH = 50;
const MAX_RETRIES = 3;
/** AniList allows ~30 req/min while degraded, so space requests out. */
const MIN_GAP_MS = 2100;

export const MEDIA_FIELDS = `id idMal title { romaji english } siteUrl status episodes format coverImage { large } nextAiringEpisode { episode airingAt }`;

export const MEDIA_BY_IDS_QUERY = `query ($ids: [Int], $page: Int) { Page(page: $page, perPage: ${ANILIST_BATCH}) { media(id_in: $ids, type: ANIME) { ${MEDIA_FIELDS} } } }`;
const SEARCH_QUERY = `query ($search: String) { Page(perPage: 10) { media(search: $search, type: ANIME, sort: [POPULARITY_DESC]) { ${MEDIA_FIELDS} } } }`;
const BY_MAL_QUERY = `query ($idMal: Int) { Media(idMal: $idMal, type: ANIME) { ${MEDIA_FIELDS} } }`;
const WATCHING_QUERY = `query ($user: String) { MediaListCollection(userName: $user, type: ANIME, status_in: [CURRENT, PLANNING]) { lists { entries { status media { ${MEDIA_FIELDS} } } } } }`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

@Injectable()
export class AnilistClient {
  private readonly logger = new Logger(AnilistClient.name);
  /** Serialises requests so a burst never exceeds the rate limit. */
  private queue: Promise<unknown> = Promise.resolve();
  private lastAt = 0;

  /** Swappable in tests. */
  wait: (ms: number) => Promise<unknown> = sleep;

  constructor(private readonly http: AppHttpService) {}

  query<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    const run = this.queue.then(() => this.send<T>(query, variables));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async send<T>(
    query: string,
    variables: Record<string, unknown>,
  ): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const gap = this.lastAt + MIN_GAP_MS - Date.now();
      if (gap > 0) await this.wait(gap);
      this.lastAt = Date.now();
      try {
        const { data } = await this.http.post(
          ANILIST_GRAPHQL,
          { query, variables },
          {
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            timeout: 15_000,
          },
        );
        return data.data as T;
      } catch (err: any) {
        const status = err?.response?.status;
        const retryable = status === 429 || (status >= 500 && status < 600);
        if (!retryable || attempt >= MAX_RETRIES) throw err;
        const retryAfter = Number(err.response?.headers?.['retry-after']);
        const ms =
          Number.isFinite(retryAfter) && retryAfter > 0
            ? retryAfter * 1000
            : 2 ** attempt * 5000;
        this.logger.warn(`AniList HTTP ${status}, retrying in ${ms}ms`);
        await this.wait(ms);
      }
    }
  }

  async mediaByIds(ids: number[]): Promise<AnilistMedia[]> {
    const out: AnilistMedia[] = [];
    for (let i = 0; i < ids.length; i += ANILIST_BATCH) {
      const chunk = ids.slice(i, i + ANILIST_BATCH);
      const data = await this.query<{ Page: { media: AnilistMedia[] } }>(
        MEDIA_BY_IDS_QUERY,
        { ids: chunk, page: 1 },
      );
      out.push(...data.Page.media);
    }
    return out;
  }

  async search(search: string): Promise<AnilistMedia[]> {
    const data = await this.query<{ Page: { media: AnilistMedia[] } }>(
      SEARCH_QUERY,
      { search },
    );
    return data.Page.media;
  }

  async byMalId(idMal: number): Promise<AnilistMedia | null> {
    try {
      const data = await this.query<{ Media: AnilistMedia | null }>(
        BY_MAL_QUERY,
        { idMal },
      );
      return data.Media;
    } catch (err: any) {
      if (err?.response?.status === 404) return null;
      throw err;
    }
  }

  /** The user's CURRENT + PLANNING anime on AniList. */
  async watching(user: string): Promise<AnilistMedia[]> {
    const data = await this.query<{
      MediaListCollection: {
        lists: { entries: { media: AnilistMedia }[] }[];
      } | null;
    }>(WATCHING_QUERY, { user });
    return (data.MediaListCollection?.lists ?? []).flatMap((l) =>
      l.entries.map((e) => e.media),
    );
  }
}

import { Injectable, Logger } from '@nestjs/common';
import type { AxiosRequestConfig } from 'axios';
import { AppHttpService } from '../../shared/http';
import { AppCacheService } from '../../shared/cache';

/**
 * Client for the nhentai API v2 (https://nhentai.net/api/v2/docs).
 * API v1 (/api/gallery, /api/galleries/search) is retired and answers 403.
 * v2 needs no Cloudflare bypass; an optional API key (NHENTAI_API_KEY)
 * only raises the per-IP rate limits (anon: gallery 20/min, search 10/min,
 * tags 15/min).
 */
const API_BASE = 'https://nhentai.net/api/v2';
const DEFAULT_THUMB_SERVER = 'https://t1.nhentai.net';
const CDN_CACHE_KEY = 'nhentai:cdn';
const CDN_TTL_MS = 24 * 60 * 60 * 1000;
const TAG_CACHE_PREFIX = 'nhentai:tag:';
const TAG_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TAG_IDS_PER_REQUEST = 100;

export const NHENTAI_SORTS = [
  'date',
  'popular',
  'popular-today',
  'popular-week',
  'popular-month',
] as const;
export type NHentaiSort = (typeof NHENTAI_SORTS)[number];

/** Thrown when nhentai answers 429; its message is safe to show users. */
export class NHentaiRateLimitError extends Error {
  constructor() {
    super('⏳ nhentai rate limit reached, try again in a minute.');
    this.name = 'NHentaiRateLimitError';
  }
}

export interface NHentaiTag {
  id: number;
  type: string;
  name: string;
  url: string;
  count: number;
}

/** A gallery as the bot shows it, built from either v2 detail or list item. */
export interface INHentai {
  id: number;
  media_id: string;
  title: {
    english: string;
    japanese: string | null;
    pretty: string | null;
  };
  /** Full URL of the cover (detail) or thumbnail (search result). */
  coverUrl: string;
  num_pages: number;
  num_favorites: number;
  /** Absent when the tags of a search result could not be resolved. */
  tags?: NHentaiTag[];
  /** Unix seconds; only known for galleries fetched by id. */
  upload_date?: number;
}

export interface NHentaiSearchResult {
  result: INHentai[];
  num_pages: number;
  total: number;
}

interface V2CoverInfo {
  path: string;
  width: number;
  height: number;
}

interface V2GalleryDetail {
  id: number;
  media_id: string;
  title: { english: string; japanese: string | null; pretty: string | null };
  cover: V2CoverInfo;
  thumbnail: V2CoverInfo;
  scanlator: string;
  upload_date: number;
  tags: NHentaiTag[];
  num_pages: number;
  num_favorites: number;
}

interface V2GalleryListItem {
  id: number;
  media_id: string;
  english_title: string;
  japanese_title: string | null;
  thumbnail: string;
  num_pages: number;
  num_favorites: number;
  tag_ids: number[];
}

interface V2Paginated<T> {
  result: T[];
  num_pages: number;
  per_page: number;
  total: number;
}

interface V2CdnConfig {
  image_servers: string[];
  thumb_servers: string[];
}

@Injectable()
export class NHentaiService {
  private readonly logger = new Logger(NHentaiService.name);

  constructor(
    private readonly httpService: AppHttpService,
    private readonly cacheService: AppCacheService,
  ) {}

  /**
   * Returns null when the gallery does not exist or the request fails.
   * Throws NHentaiRateLimitError on 429 (also for the methods below).
   */
  public async getGallery(code: string | number): Promise<INHentai | null> {
    const id = Number(code);
    if (!Number.isInteger(id) || id <= 0) return null;
    try {
      const { data } = await this.httpService.get<V2GalleryDetail>(
        `${API_BASE}/galleries/${id}`,
        this.requestConfig(),
      );
      const thumbServer = await this.getThumbServer();
      return {
        id: data.id,
        media_id: data.media_id,
        title: data.title,
        coverUrl: `${thumbServer}/${data.cover.path}`,
        num_pages: data.num_pages,
        num_favorites: data.num_favorites,
        tags: data.tags,
        upload_date: data.upload_date,
      };
    } catch (err: any) {
      if (err.response?.status === 404) return null;
      this.handleRequestError(`gallery ${id}`, err);
      return null;
    }
  }

  /** Returns a random existing gallery, or null on failure. */
  public async getRandomGallery(): Promise<INHentai | null> {
    try {
      const { data } = await this.httpService.get<{ id: number }>(
        `${API_BASE}/galleries/random`,
        this.requestConfig(),
      );
      return data?.id ? await this.getGallery(data.id) : null;
    } catch (err: any) {
      if (err instanceof NHentaiRateLimitError) throw err;
      this.handleRequestError('random gallery', err);
      return null;
    }
  }

  /**
   * Search galleries. Supports nhentai's query syntax (`artist:name`,
   * `language:english`, `-word`, `pages:>10`, ...). Returns null on failure.
   */
  public async searchGallery(
    query: string,
    sort: string = 'popular',
    page: number = 1,
  ): Promise<NHentaiSearchResult | null> {
    const params = {
      query: query.trim() || '+',
      sort: NHENTAI_SORTS.includes(sort as NHentaiSort) ? sort : 'popular',
      page: Number.isInteger(page) && page > 0 ? page : 1,
    };
    try {
      const { data } = await this.httpService.get<
        V2Paginated<V2GalleryListItem>
      >(`${API_BASE}/search`, this.requestConfig({ params }));

      const thumbServer = await this.getThumbServer();
      const tags = await this.getTagsByIds(
        data.result.flatMap((item) => item.tag_ids),
      );

      return {
        num_pages: data.num_pages,
        total: data.total,
        result: data.result.map((item) => ({
          id: item.id,
          media_id: item.media_id,
          title: {
            english: item.english_title,
            japanese: item.japanese_title,
            pretty: null,
          },
          coverUrl: `${thumbServer}/${item.thumbnail}`,
          num_pages: item.num_pages,
          num_favorites: item.num_favorites,
          tags: tags
            ? item.tag_ids
                .map((tagId) => tags.get(tagId))
                .filter((tag): tag is NHentaiTag => !!tag)
            : undefined,
        })),
      };
    } catch (err: any) {
      this.handleRequestError(`search "${params.query}"`, err);
      return null;
    }
  }

  /**
   * Resolves tag ids to tags, caching each one. Returns null if the lookup
   * fails, so search results can still be shown without tags.
   */
  private async getTagsByIds(
    ids: number[],
  ): Promise<Map<number, NHentaiTag> | null> {
    const tags = new Map<number, NHentaiTag>();
    const missing: number[] = [];

    for (const id of new Set(ids)) {
      const cached = await this.cacheService.get<NHentaiTag>(
        TAG_CACHE_PREFIX + id,
      );
      if (cached) tags.set(id, cached);
      else missing.push(id);
    }

    try {
      for (let i = 0; i < missing.length; i += TAG_IDS_PER_REQUEST) {
        const chunk = missing.slice(i, i + TAG_IDS_PER_REQUEST);
        const { data } = await this.httpService.get<NHentaiTag[]>(
          `${API_BASE}/tags/ids`,
          this.requestConfig({ params: { ids: chunk.join(',') } }),
        );
        for (const tag of data) {
          const slim: NHentaiTag = {
            id: tag.id,
            type: tag.type,
            name: tag.name,
            url: tag.url,
            count: tag.count,
          };
          tags.set(tag.id, slim);
          await this.cacheService.set(
            TAG_CACHE_PREFIX + tag.id,
            slim,
            TAG_TTL_MS,
          );
        }
      }
    } catch (err: any) {
      this.logRequestError('tag lookup', err);
      return null;
    }
    return tags;
  }

  private async getThumbServer(): Promise<string> {
    const cached = await this.cacheService.get<string>(CDN_CACHE_KEY);
    if (cached) return cached;
    try {
      const { data } = await this.httpService.get<V2CdnConfig>(
        `${API_BASE}/cdn`,
        this.requestConfig(),
      );
      const server = data.thumb_servers?.[0];
      if (server) {
        await this.cacheService.set(CDN_CACHE_KEY, server, CDN_TTL_MS);
        return server;
      }
    } catch (err: any) {
      this.logRequestError('CDN config', err);
    }
    return DEFAULT_THUMB_SERVER;
  }

  private requestConfig(config: AxiosRequestConfig = {}): AxiosRequestConfig {
    const apiKey = process.env.NHENTAI_API_KEY;
    return {
      timeout: 15000,
      ...config,
      headers: {
        Accept: 'application/json',
        ...(apiKey ? { Authorization: `Key ${apiKey}` } : {}),
        ...config.headers,
      },
    };
  }

  /** Logs the failure; rethrows a rate limit as NHentaiRateLimitError. */
  private handleRequestError(what: string, err: any): void {
    this.logRequestError(what, err);
    if (err.response?.status === 429) throw new NHentaiRateLimitError();
  }

  private logRequestError(what: string, err: any): void {
    const status = err.response?.status;
    if (status === 429) {
      this.logger.warn(`nhentai rate limit hit (${what})`);
      return;
    }
    this.logger.error(
      `nhentai request failed (${what}): ${status ?? err.code ?? ''} ${err.message ?? err}`,
    );
  }
}

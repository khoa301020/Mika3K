import { Injectable, Logger } from '@nestjs/common';
import { AppHttpService } from '../../shared/http';
import * as C from './mal.constants';
import type { IAnimeEpisode } from './mal.types';

/** Tenrai public limits: 4 req/s and 120 req/min per IP. */
export const TENRAI_MIN_GAP_MS = 300;
const MAX_RETRIES = 2;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

@Injectable()
export class MalService {
  private readonly logger = new Logger(MalService.name);
  /** Serialises calls so paging (e.g. long episode lists) stays under 4 req/s. */
  private queue: Promise<unknown> = Promise.resolve();
  private lastAt = 0;
  /** Swappable in tests. */
  wait: (ms: number) => Promise<unknown> = sleep;

  constructor(private readonly httpService: AppHttpService) {}

  private get(url: string) {
    const run = this.queue.then(() => this.send(url));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async send(url: string) {
    for (let attempt = 0; ; attempt++) {
      const gap = this.lastAt + TENRAI_MIN_GAP_MS - Date.now();
      if (gap > 0) await this.wait(gap);
      this.lastAt = Date.now();
      try {
        return await this.httpService.get(url, { timeout: 15_000 });
      } catch (err: any) {
        const status = err?.response?.status;
        if (status !== 429 || attempt >= MAX_RETRIES) throw err;
        const retryAfter = Number(err.response?.headers?.['retry-after']);
        const ms = retryAfter > 0 ? Math.min(retryAfter, 30) * 1000 : 2000;
        this.logger.warn(`Tenrai 429, retrying in ${ms}ms`);
        await this.wait(ms);
      }
    }
  }

  // --- Anime ---
  async animeSearch(queryString: string) {
    const { data } = await this.get(`${C.JIKAN_ANIME_SEARCH}?${queryString}`);
    return data;
  }
  async animeGenres(queryString: string) {
    const { data } = await this.get(`${C.JIKAN_GENRES_ANIME}?${queryString}`);
    return data;
  }
  async animeCharacters(id: string) {
    const { data } = await this.get(C.ANIME_CHARACTERS(id));
    return data;
  }
  async animeEpisodes(id: string): Promise<IAnimeEpisode[]> {
    let page = 1;
    const { data: first } = await this.get(
      `${C.ANIME_EPISODES(id)}?page=${page}`,
    );
    let all: any[] = first.data;
    const totalPages = first.pagination?.last_visible_page ?? 1;
    while (page < totalPages) {
      page++;
      const { data: next } = await this.get(
        `${C.ANIME_EPISODES(id)}?page=${page}`,
      );
      all = [...all, ...next.data];
    }
    return all;
  }
  async animeThemes(id: string) {
    const { data } = await this.get(C.ANIME_THEMES(id));
    return data;
  }
  async animeStaff(id: string) {
    const { data } = await this.get(C.ANIME_STAFF(id));
    return data;
  }
  async animeStatistics(id: string) {
    const { data } = await this.get(C.ANIME_STATISTICS(id));
    return data;
  }

  // --- Manga ---
  async mangaSearch(queryString: string) {
    const { data } = await this.get(`${C.JIKAN_MANGA_SEARCH}?${queryString}`);
    return data;
  }
  async mangaGenres(queryString: string) {
    const { data } = await this.get(`${C.JIKAN_GENRES_MANGA}?${queryString}`);
    return data;
  }
  async mangaCharacters(id: string) {
    const { data } = await this.get(C.MANGA_CHARACTERS(id));
    return data;
  }
  async mangaStatistics(id: string) {
    const { data } = await this.get(C.MANGA_STATISTICS(id));
    return data;
  }

  // --- Character ---
  async characterSearch(queryString: string) {
    const { data } = await this.get(
      `${C.JIKAN_CHARACTER_SEARCH}?${queryString}`,
    );
    return data;
  }

  // --- People ---
  async peopleSearch(queryString: string) {
    const { data } = await this.get(`${C.JIKAN_PEOPLE_SEARCH}?${queryString}`);
    return data;
  }

  // --- Links (anime & manga) ---
  async relations(kind: 'anime' | 'manga', id: string) {
    const { data } = await this.get(C.RELATIONS(kind, id));
    return data;
  }
  async recommendations(kind: 'anime' | 'manga', id: string) {
    const { data } = await this.get(C.RECOMMENDATIONS(kind, id));
    return data;
  }
  async animeStreaming(id: string) {
    const { data } = await this.get(C.ANIME_STREAMING(id));
    return data;
  }

  /** `season`: now | upcoming | <year>/<winter|spring|summer|fall>. */
  async season(season: string, queryString: string) {
    const { data } = await this.get(`${C.SEASONS}/${season}?${queryString}`);
    return data;
  }
}

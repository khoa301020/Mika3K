import { Injectable, Logger } from '@nestjs/common';
import { AppHttpService } from '../../shared/http';
import type { THsrSetInfo } from './hoyolab-characters.view';

/**
 * HSR relic sets (set id → name and 2/4-piece bonuses). HoYoLAB's battle chronicle names the
 * pieces but not their set, so the names are read at runtime from the
 * StarRailRes game-data index (Mar-7th/StarRailRes, data only, nothing is
 * vendored). Cached for a day; on failure the last good map (or {}) is used
 * and cards simply show piece names.
 */
export const RELIC_SETS_URL =
  'https://raw.githubusercontent.com/Mar-7th/StarRailRes/master/index_min/vi/relic_sets.json';
const TTL_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class HsrRelicSets {
  private readonly logger = new Logger(HsrRelicSets.name);
  private names: THsrSetInfo = {};
  private fetchedAt = 0;
  private pending: Promise<THsrSetInfo> | null = null;

  constructor(private readonly http: AppHttpService) {}

  async get(): Promise<THsrSetInfo> {
    if (Date.now() - this.fetchedAt < TTL_MS) return this.names;
    this.pending ??= this.load().finally(() => (this.pending = null));
    return this.pending;
  }

  private async load(): Promise<THsrSetInfo> {
    try {
      const res: any = await this.http.get(RELIC_SETS_URL, { timeout: 10000 });
      const data = res.data ?? {};
      const names: THsrSetInfo = {};
      for (const [id, set] of Object.entries<any>(data))
        if (typeof set?.name === 'string')
          names[id] = {
            name: set.name,
            effects: Array.isArray(set.desc) ? set.desc.map(String) : [],
          };
      if (Object.keys(names).length) this.names = names;
    } catch (e) {
      this.logger.warn(`relic sets: ${(e as Error)?.message}`);
    }
    // Retry failures after the TTL too, not on every card.
    this.fetchedAt = Date.now();
    return this.names;
  }
}

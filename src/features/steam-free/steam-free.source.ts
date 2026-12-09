import { Injectable, Logger } from '@nestjs/common';
import { AppHttpService } from '../../shared/http';
import type { ISteamFreeDeal } from './steam-free.messages';
import { parseFreeUntil, parseSearchResults } from './steam-free.parse';

const STORE = 'https://store.steampowered.com';
/** Age gate passed, times in UTC (parseFreeUntil relies on it). */
const COOKIE =
  'birthtime=0; lastagecheckage=1-0-1990; wants_mature_content=1; timezoneOffset=0,0';
const HEADERS = { Cookie: COOKIE, 'Accept-Language': 'en-US,en;q=0.9' };

/**
 * Steam store as the source of free-to-keep offers. The search filter
 * `maxprice=free&specials=1` lists only items discounted to zero; free
 * weekends (price unchanged, "play for free") and free-to-play titles
 * never match. No API key needed.
 */
@Injectable()
export class SteamFreeSource {
  private readonly logger = new Logger(SteamFreeSource.name);

  constructor(private readonly http: AppHttpService) {}

  async listFreeToKeep(): Promise<ISteamFreeDeal[]> {
    const { data } = await this.http.get<{ results_html: string }>(
      `${STORE}/search/results/`,
      {
        params: {
          maxprice: 'free',
          specials: 1,
          infinite: 1,
          count: 50,
          cc: 'us',
          l: 'english',
        },
        headers: HEADERS,
        timeout: 20_000,
      },
    );
    const hits = parseSearchResults(data?.results_html ?? '');
    const deals: ISteamFreeDeal[] = [];
    for (const hit of hits) {
      deals.push(
        await this.details(hit.appId, hit.url, hit.name, hit.originalPrice),
      );
    }
    return deals;
  }

  /** appdetails (type, image, description) + app page (end of offer). */
  async details(
    appId: string,
    url = `${STORE}/app/${appId}/`,
    name = `App ${appId}`,
    originalPrice: string | null = null,
  ): Promise<ISteamFreeDeal> {
    const deal: ISteamFreeDeal = {
      appId,
      name,
      type: 'game',
      url,
      originalPrice,
    };
    try {
      const { data } = await this.http.get<any>(`${STORE}/api/appdetails`, {
        params: { appids: appId, cc: 'us', l: 'english' },
        timeout: 20_000,
      });
      const d = data?.[appId]?.data;
      if (d) {
        deal.name = d.name ?? name;
        deal.type = d.type ?? deal.type;
        deal.baseGame = d.fullgame?.name ?? null;
        deal.image = d.header_image ?? null;
        deal.description = d.short_description
          ? decodeEntities(d.short_description)
          : null;
        deal.originalPrice =
          d.price_overview?.initial_formatted || originalPrice;
      }
    } catch (err) {
      this.logger.warn(`appdetails ${appId}: ${(err as Error).message}`);
    }
    try {
      const { data } = await this.http.get<string>(`${STORE}/app/${appId}/`, {
        params: { cc: 'us', l: 'english' },
        headers: HEADERS,
        timeout: 20_000,
        responseType: 'text',
      });
      deal.endsAt = parseFreeUntil(String(data));
    } catch (err) {
      this.logger.warn(`app page ${appId}: ${(err as Error).message}`);
    }
    return deal;
  }
}

function decodeEntities(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();
}

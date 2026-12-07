import type { SnsProvider } from '../sns-embed/types';
import { PixivConstants } from './pixiv.constants';
import {
  phixivCard,
  phixivPageUrls,
  pixivCard,
  pixivImageUrls,
} from './pixiv.embeds';
import type { IPixivAjaxResponse, IPixivIllust, IPixivPage } from './types';

/**
 * Pixiv as an SNS provider (used by Telegram): pixiv's ajax API with every
 * page, then the phixiv artwork page when the API refuses.
 */
export const PixivProvider: SnsProvider = {
  name: 'Pixiv',
  regex: PixivConstants.PIXIV_ILLUST_URL_REGEX,
  async resolve(url, fetcher) {
    const id = url.match(PixivConstants.PIXIV_ILLUST_URL_REGEX)?.[1];
    if (!id) return null;
    try {
      const res = await fetcher.json<IPixivAjaxResponse<IPixivIllust>>(
        PixivConstants.ILLUST_API(id),
        PixivConstants.API_HEADERS,
      );
      if (res && !res.error && res.body?.illustId) {
        let pages: IPixivPage[] = [];
        if (res.body.pageCount > 1) {
          const p = await fetcher
            .json<IPixivAjaxResponse<IPixivPage[]>>(
              PixivConstants.PAGES_API(id),
              PixivConstants.API_HEADERS,
            )
            .catch(() => null);
          if (p && !p.error && Array.isArray(p.body)) pages = p.body;
        }
        let images = pixivImageUrls(res.body, pages);
        // Login-only (R-18) works: the API hides the images, phixiv has them.
        if (!images.length)
          images = phixivPageUrls(
            await fetcher.html(PixivConstants.PHIXIV_PAGE(id)).catch(() => ''),
            res.body.pageCount,
          );
        return { ...pixivCard(res.body), images };
      }
    } catch {
      // fall through to phixiv
    }
    return phixivCard(await fetcher.html(PixivConstants.PHIXIV_PAGE(id)), id);
  },
};

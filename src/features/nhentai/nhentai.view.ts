import {
  INHentai,
  NHentaiRateLimitError,
  NHentaiService,
} from './nhentai.service';

/**
 * Platform-neutral nhentai logic. Every chat platform (Discord, Telegram,
 * later others) finds codes, looks them up and builds its message from the
 * same NHentaiView, so a new platform only needs a presenter.
 */

export const NHENTAI_MAX_CODES_PER_MESSAGE = 3;
/** Pause between lookups of one message (anonymous API: 20 galleries/min). */
const LOOKUP_DELAY_MS = 3333;

/** 6-digit codes in free text, ignoring links, mentions and custom emojis. */
export const findNHentaiCodes = (
  text: string,
  max = NHENTAI_MAX_CODES_PER_MESSAGE,
): string[] => {
  const codes =
    text
      .replace(/<a?:.+?:\d+>/g, '') // Discord custom emojis
      .replace(/<@!?\d+>/g, '') // Discord mentions
      .replace(/https?:\/\/\S+/g, '')
      .match(/(?<!\d)\d{6}(?!\d)/g) ?? [];
  return [...new Set(codes)].slice(0, max);
};

export type NHentaiLookup =
  | { code: string; status: 'ok'; gallery: INHentai }
  | { code: string; status: 'not_found' }
  | { code: string; status: 'rate_limited'; message: string };

/**
 * Looks up codes one by one. Stops at the first rate limit: the remaining
 * codes would fail too. getGallery already turns other errors into null.
 */
export const lookupNHentaiCodes = async (
  service: NHentaiService,
  codes: string[],
): Promise<NHentaiLookup[]> => {
  const results: NHentaiLookup[] = [];
  for (const [i, code] of codes.entries()) {
    if (i > 0) await new Promise((r) => setTimeout(r, LOOKUP_DELAY_MS));
    try {
      const gallery = await service.getGallery(code);
      results.push(
        gallery
          ? { code, status: 'ok', gallery }
          : { code, status: 'not_found' },
      );
    } catch (err) {
      if (!(err instanceof NHentaiRateLimitError)) throw err;
      results.push({ code, status: 'rate_limited', message: err.message });
      break;
    }
  }
  return results;
};

export interface NHentaiViewField {
  key: 'tag' | 'parody' | 'character' | 'artist' | 'language';
  label: string;
  /** Names joined with ", ", or "none". */
  value: string;
  /** Each tag with how many galleries carry it (0 when unknown). */
  items: Array<{ name: string; count: number }>;
}

/** What any platform shows for one gallery. */
export interface NHentaiView {
  id: number;
  title: string;
  /** Original (usually Japanese) title, when it differs from `title`. */
  originalTitle: string | null;
  url: string;
  coverUrl: string;
  pages: number;
  favorites: number;
  uploadedAt: Date | null;
  /** Tag groups, in display order; empty when tags could not be resolved. */
  tagFields: NHentaiViewField[];
}

const TAG_FIELDS: Array<Pick<NHentaiViewField, 'key' | 'label'>> = [
  { key: 'parody', label: 'Parodies' },
  { key: 'character', label: 'Characters' },
  { key: 'artist', label: 'Artists' },
  { key: 'language', label: 'Languages' },
  { key: 'tag', label: 'Tags' },
];

export const toNHentaiView = (data: INHentai): NHentaiView => ({
  id: data.id,
  title:
    data.title.pretty ||
    data.title.english ||
    data.title.japanese ||
    `#${data.id}`,
  originalTitle:
    data.title.japanese &&
    data.title.japanese !==
      (data.title.pretty || data.title.english || data.title.japanese)
      ? data.title.japanese
      : null,
  url: `https://nhentai.net/g/${data.id}/`,
  coverUrl: data.coverUrl,
  pages: data.num_pages,
  favorites: data.num_favorites,
  uploadedAt: data.upload_date ? new Date(data.upload_date * 1000) : null,
  tagFields: data.tags
    ? TAG_FIELDS.map(({ key, label }) => {
        const items = data
          .tags!.filter((t) => t.type === key)
          .map((t) => ({ name: t.name, count: t.count ?? 0 }));
        return {
          key,
          label,
          items,
          value: items.map((t) => t.name).join(', ') || 'none',
        };
      })
    : [],
});

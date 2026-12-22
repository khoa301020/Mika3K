import { EmbedField } from 'discord.js';

export interface IFxEmbed {
  source: string;
  url: string;
  title: string;
  themeColor: number;
  author: IFxAuthor;
  description: string;
  /** Cover image per video (same order as videos; '' when unknown). */
  videoThumbs?: string[];
  /** Tags without '#' (pixiv), shown apart from the text. */
  tags?: string[];
  thumbnail?: string;
  images?: string[];
  videos?: string[];
  fields?: EmbedField[];
  icon?: string;
  /** Engagement line under the media, e.g. "💬 4 · 🔁 481 · ❤️ 759". */
  stats?: string;
  /** When the post was made (unix seconds). */
  timestamp?: number;
  /** Platform label in the footer, e.g. "𝕏". Defaults to the source. */
  platform?: string;
  /**
   * Slide order of a mixed gallery: 'image' / 'video' per slide, taking the
   * next item of `images` / `videos`. Absent = videos first, then images.
   */
  order?: ('image' | 'video')[];
  /** Small note under the card, e.g. that only a reduced preview was available. */
  note?: string;
  /** Post flagged NSFW by its platform: media is hidden outside NSFW channels. */
  nsfw?: boolean;
  /**
   * The post loaded, but its media did not: no automatic card (the platform's
   * own preview shows as much) and no failure reaction either.
   */
  skip?: boolean;
}

export interface IFxAuthor {
  name: string;
  url: string;
  /** Handle without "@", shown as a link after the name. */
  handle?: string;
  verified?: boolean;
  /** Where it was posted, shown as "<name> on <context>" (e.g. a subreddit). */
  context?: { text: string; url?: string };
  icon_url?: string;
}

/**
 * Media in slide order: `data.order` when given, else videos then images.
 * `videoRefs` replaces each video (same index) with what to show for it;
 * '' or null drops that video.
 */
export function orderedMedia(
  data: Pick<IFxEmbed, 'order' | 'images' | 'videos'>,
  videoRefs: (string | null | undefined)[] = data.videos ?? [],
  imageRefs: string[] = data.images ?? [],
): string[] {
  const order = data.order ?? [
    ...videoRefs.map(() => 'video' as const),
    ...imageRefs.map(() => 'image' as const),
  ];
  let v = 0;
  let i = 0;
  const out: string[] = [];
  for (const kind of order) {
    const ref = kind === 'video' ? videoRefs[v++] : imageRefs[i++];
    if (ref) out.push(ref);
  }
  // Anything the order did not cover still shows, after it.
  for (; v < videoRefs.length; v++) if (videoRefs[v]) out.push(videoRefs[v]!);
  for (; i < imageRefs.length; i++) if (imageRefs[i]) out.push(imageRefs[i]);
  return out;
}

export type TEmbedType = 'tweet' | 'user';

/** What a provider needs from the outside world (injected, so tests can fake it). */
export interface SnsFetcher {
  json<T = any>(url: string, headers?: Record<string, string>): Promise<T>;
  /** GET as Discordbot so fixer sites answer with their OpenGraph page. */
  html(url: string): Promise<string>;
}

/**
 * One platform. Adding a platform = one file exporting this + an entry in
 * providers/index.ts.
 */
export interface SnsProvider {
  name: string;
  /** Matches the platform's links; must not be global (no `g` flag). */
  regex: RegExp;
  resolve(url: string, fetcher: SnsFetcher): Promise<IFxEmbed | null>;
}

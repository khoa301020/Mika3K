import { IFxEmbed, SnsProvider } from '../types';
import { parseOgMeta } from './og';

const FIX_HOST = 'https://uuinstagram.com';
const MAX_SLIDES = 20;

/** Where /videos/<id>/<n> redirects (the CDN file of slide n), or null past the end. */
export type SlideProbe = (url: string) => Promise<string | null>;

const probeRedirect: SlideProbe = async (url) => {
  const r = await fetch(url, { redirect: 'manual' });
  const to = r.headers.get('location');
  return r.status >= 300 && r.status < 400 && to?.startsWith('https://')
    ? to
    : null;
};

/**
 * Instagram posts and reels through uuinstagram (an InstaFix instance):
 * twitter:title = "@handle", og:description = caption. Media sits behind
 * /videos/<id>/<n>, one per carousel slide, each a redirect to the CDN file
 * (a .jpg for photos, an .mp4 for videos).
 */
export function instagramProvider(
  probe: SlideProbe = probeRedirect,
): SnsProvider {
  return {
    name: 'Instagram',
    regex:
      /https?:\/\/(?:www\.)?instagram\.com\/(?:[\w.]+\/)?(?:p|reels?|tv)\/[\w-]+[^\s<>]*/i,
    async resolve(url, fetcher): Promise<IFxEmbed | null> {
      const id = url.match(/\/(?:p|reels?|tv)\/([\w-]+)/i)?.[1];
      if (!id) return null;
      const og = parseOgMeta(await fetcher.html(`${FIX_HOST}/p/${id}/`));
      const handle = og.title?.replace(/^@/, '');
      if (!handle || /not found/i.test(og.description ?? '')) return null;

      // All slides at once (a carousel holds at most 20); the first miss ends it.
      const probed = await Promise.all(
        Array.from({ length: MAX_SLIDES }, (_, n) =>
          probe(`${FIX_HOST}/videos/${id}/${n + 1}`).catch(() => null),
        ),
      );
      const end = probed.indexOf(null);
      const slides = (end < 0 ? probed : probed.slice(0, end)) as string[];
      const order = slides.map((to) =>
        /\.mp4(?:\?|$)/i.test(to) ? ('video' as const) : ('image' as const),
      );
      const images = slides.filter((_, k) => order[k] === 'image');
      const videos = slides.filter((_, k) => order[k] === 'video');

      return {
        source: 'Instagram',
        platform: 'Instagram',
        url: `https://www.instagram.com/p/${id}/`,
        title: '',
        themeColor: 0xe1306c,
        author: {
          name: handle,
          handle,
          url: `https://www.instagram.com/${handle}/`,
        },
        description: og.description ?? '',
        images,
        videos,
        order,
      };
    },
  };
}

export const InstagramProvider = instagramProvider();

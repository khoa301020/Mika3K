import { dayjs } from '../../../shared/utils/datetime.util';
import { SnsProvider } from '../types';
import { firstOf, isErrorPage } from './fallback';
import { ogProvider, swapHost } from './og';

/** ⌚ 2026/12/08 21:44:12 UTC+07 → unix seconds. */
function facebedTime(line?: string): number | undefined {
  const m = line?.match(
    /(\d{4})\/(\d\d)\/(\d\d) (\d\d):(\d\d):(\d\d) UTC([+-]\d\d)(?::?(\d\d))?/,
  );
  if (!m) return undefined;
  const offset = `${m[7]}:${m[8] ?? '00'}`;
  const t = dayjs(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${offset}`);
  return t.isValid() ? t.unix() : undefined;
}

/**
 * Facebook public posts through facebed (facebed.com, by pi.kt): og:title is
 * the page or person, og:description the post text, og:url the canonical
 * post link, og:site_name "facebed by pi.kt / ⌚ time / 👍 😢 12K • 💬 63 • 🔁 104".
 * Private or login-only posts come back as "Log in or sign up to view"
 * (dropped as an error page).
 */
const toFacebed = swapHost(
  /(?:(?:www|m|web|mbasic)\.)?facebook\.com/i,
  'facebed.com',
);

const FACEBOOK_REGEX =
  /https?:\/\/(?:(?:www|m|web|mbasic)\.)?facebook\.com\/(?:[\w.-]+\/posts\/[\w-]+|share\/(?:[pvr]\/)?[\w-]+|permalink\.php\?[^\s<>]+|story\.php\?[^\s<>]+|reel\/\d+|watch\/?\?v=\d+|groups\/[\w.-]+\/(?:(?:posts|permalink)\/[\w-]+|\?[^\s<>]*multi_permalinks=\d+))[^\s<>]*/i;

/** Group feed links (?multi_permalinks=X) → /groups/{gid}/posts/{X}. */
const groupPostUrl = (url: string): string => {
  const g = url.match(
    /\/groups\/([\w.-]+)\/?\?[^\s<>]*?multi_permalinks=(\d+)/,
  );
  return g ? `https://www.facebook.com/groups/${g[1]}/posts/${g[2]}` : url;
};

const Facebed = ogProvider({
  name: 'Facebook',
  color: 0x0866ff,
  regex: FACEBOOK_REGEX,
  // Group feed links hit facebed's login wall; the /posts/ form resolves.
  toFixUrl: (url) => toFacebed(groupPostUrl(url)),
  map: (og, embed, url) => {
    const lines = (og.siteName ?? '').split('\n').map((l) => l.trim());
    const statsLine = lines.find((l) => /[💬🔁]/u.test(l));
    const page = og.url?.match(
      /^https:\/\/www\.facebook\.com\/([\w.-]+)\//,
    )?.[1];
    return {
      ...embed,
      url: og.url?.startsWith('https://www.facebook.com/') ? og.url : url,
      platform: 'Facebook',
      author: {
        name: og.title || 'Facebook',
        url:
          page && !/^(groups|permalink\.php|story\.php)$/.test(page)
            ? `https://www.facebook.com/${page}`
            : url,
      },
      title: '',
      description: og.description ?? '',
      stats: statsLine?.replace(/\s*•\s*/g, ' · '),
      timestamp: facebedTime(lines.find((l) => l.startsWith('⌚'))),
    };
  },
});

/** Waits before asking facebed again. */
const RETRY_WAITS_MS = [2000, 5000];

/**
 * facebed is self-hosted and blips: HTTP 530, or Facebook's login wall for a
 * public post that loads fine on the next try. Both are worth a retry.
 */
const withRetry = (p: SnsProvider, waitsMs: number[]): SnsProvider => ({
  ...p,
  async resolve(url, fetcher) {
    for (const wait of waitsMs) {
      const data = await p.resolve(url, fetcher).catch(() => null);
      if (data && !isErrorPage(data)) return data;
      await new Promise((r) => setTimeout(r, wait));
    }
    return p.resolve(url, fetcher);
  },
});

/**
 * Facebook's own page, as served to link-preview crawlers: name, text and
 * one image (no stats, time or video). og:title is the page or person;
 * for group posts "Group | text", for reels "963K views · 42K reactions | Name".
 */
const FacebookPage = ogProvider({
  name: 'Facebook',
  color: 0x0866ff,
  regex: FACEBOOK_REGEX,
  toFixUrl: groupPostUrl,
  map: (og, embed, url) => {
    const parts = (og.title ?? '').split(' | ');
    const name =
      parts.length > 1 && /\d.*·/.test(parts[0])
        ? parts[parts.length - 1]
        : parts[0];
    return {
      ...embed,
      url: og.url?.startsWith('https://www.facebook.com/') ? og.url : url,
      platform: 'Facebook',
      author: { name: name || 'Facebook', url },
      title: '',
      description: og.description ?? '',
      images: og.images.slice(0, 1),
      videos: [],
      note: '⚠️ Chưa lấy được bài đầy đủ, tạm hiển thị bản xem trước.',
    };
  },
});

/**
 * Facebook words its login wall in the language of the server's location
 * ("Aanmelden of registreren om te bekijken"), so the text cannot tell it
 * apart. It has no picture, unlike a post's preview: no picture, no card.
 */
const FacebookDirect: SnsProvider = {
  ...FacebookPage,
  async resolve(url, fetcher) {
    const data = await FacebookPage.resolve(url, fetcher);
    return data?.images?.length ? data : null;
  },
};

/** `retryWaitsMs` is a parameter so tests do not wait. */
export const facebookProvider = (retryWaitsMs = RETRY_WAITS_MS): SnsProvider =>
  firstOf(withRetry(Facebed, retryWaitsMs), FacebookDirect);

export const FacebookProvider = facebookProvider();

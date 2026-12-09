import { dayjs } from '../../../shared/utils/datetime.util';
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

export const FacebookProvider = ogProvider({
  name: 'Facebook',
  color: 0x0866ff,
  regex:
    /https?:\/\/(?:(?:www|m|web|mbasic)\.)?facebook\.com\/(?:[\w.-]+\/posts\/[\w-]+|share\/(?:[pvr]\/)?[\w-]+|permalink\.php\?[^\s<>]+|story\.php\?[^\s<>]+|reel\/\d+|watch\/?\?v=\d+|groups\/[\w.-]+\/(?:(?:posts|permalink)\/[\w-]+|\?[^\s<>]*multi_permalinks=\d+))[^\s<>]*/i,
  toFixUrl: (url) => {
    // Group feed links (?multi_permalinks=X) hit facebed's login wall; the
    // /groups/{gid}/posts/{X} form resolves.
    const g = url.match(
      /\/groups\/([\w.-]+)\/?\?[^\s<>]*?multi_permalinks=(\d+)/,
    );
    const fixed = g
      ? `https://www.facebook.com/groups/${g[1]}/posts/${g[2]}`
      : url;
    return toFacebed(fixed);
  },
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

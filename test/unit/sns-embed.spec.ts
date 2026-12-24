import { readFileSync } from 'fs';
import { join } from 'path';
import { ChannelType } from 'discord.js';
import { dayjs } from '../../src/shared/utils/datetime.util';
import {
  findSnsLinks,
  parseOgMeta,
  SNS_PROVIDERS,
} from '../../src/features/sns-embed/providers';
import { facebookProvider } from '../../src/features/sns-embed/providers/facebook.provider';
import { firstOf } from '../../src/features/sns-embed/providers/fallback';
import {
  tikwmToEmbed,
  TiktokProvider,
} from '../../src/features/sns-embed/providers/tiktok.provider';
import { allowsNsfw } from '../../src/features/sns-embed/sns-embed.nsfw';
import { SnsEmbedService } from '../../src/features/sns-embed/sns-embed.service';
import { SnsEmbedConstants } from '../../src/features/sns-embed/sns-embed.constants';
import { SnsFetcher } from '../../src/features/sns-embed/types';
import {
  authorLine,
  FxSnsMessage,
} from '../../src/features/sns-embed/sns-embed.embeds';

const fixture = (name: string) =>
  readFileSync(join(__dirname, '../fixtures/sns-embed', name), 'utf8');

/** Serves a fixture for the expected backend URL, fails on anything else. */
const fakeFetcher = (
  routes: Record<string, string>,
): SnsFetcher & { calls: string[] } => {
  const calls: string[] = [];
  const get = (url: string) => {
    calls.push(url);
    const hit = routes[url];
    if (!hit) throw new Error(`unexpected fetch ${url}`);
    return fixture(hit);
  };
  return {
    calls,
    json: (url) => Promise.resolve(JSON.parse(get(url))),
    html: (url) => Promise.resolve(get(url)),
  };
};

const resolve = async (url: string, routes: Record<string, string>) => {
  const [link] = findSnsLinks(url);
  expect(link).toBeDefined();
  const fetcher = fakeFetcher(routes);
  const data = await link.provider.resolve(link.url, fetcher);
  return { link, data, fetcher };
};

describe('findSnsLinks', () => {
  it('finds each platform in message order and skips <suppressed> links', () => {
    const links = findSnsLinks(
      'a https://bsky.app/profile/bsky.app/post/3lgu4lg6j2k2v b ' +
        '<https://x.com/jack/status/20> https://x.com/jack/status/20 ' +
        'https://www.reddit.com/r/pics/comments/92dd8/test_post_please_ignore/',
    );
    expect(links.map((l) => l.provider.name)).toEqual([
      'Bluesky',
      'Twitter',
      'Reddit',
    ]);
  });

  it('ignores lookalike hosts and non-post pages', () => {
    expect(findSnsLinks('https://dropbox.com/s/x')).toHaveLength(0);
    expect(findSnsLinks('https://notreddit.com/r/a/comments/b')).toHaveLength(
      0,
    );
    expect(findSnsLinks('https://www.notinstagram.com/p/abc/')).toHaveLength(0);
  });

  it('X pages that are not a post or profile are not links', () => {
    for (const path of [
      'home',
      'Home',
      'i/spaces/1abc',
      'i/lists/123',
      'search?q=cat',
      'hashtag/cat',
      'settings/account',
    ])
      expect(findSnsLinks(`https://x.com/${path}`)).toHaveLength(0);
    // Posts under a reserved path, and names that only start like one.
    for (const path of ['i/status/20', 'homestead', 'i_am', 'jack/status/20'])
      expect(findSnsLinks(`https://x.com/${path}`)[0]?.url).toBe(
        `https://x.com/${path}`,
      );
  });

  it('every provider regex is non-global (global ones break .match groups)', () => {
    for (const p of SNS_PROVIDERS) expect(p.regex.flags).not.toContain('g');
  });
});

describe('providers (fixtures from live responses, 2026-12-06)', () => {
  it('Twitter tweet with a photo (fxtwitter)', async () => {
    const { data } = await resolve(
      'https://x.com/BarackObama/status/896523232098078720',
      {
        'https://api.fxtwitter.com/BarackObama/status/896523232098078720':
          'fxtwitter-photo.json',
      },
    );
    expect(data).toMatchObject({
      source: 'twitter',
      url: 'https://x.com/BarackObama/status/896523232098078720',
      images: ['https://pbs.twimg.com/media/DHEXH7RV0AAUwKj.jpg?name=orig'],
      videos: [],
      nsfw: false,
    });
    expect(data!.author).toMatchObject({
      name: 'Barack Obama',
      handle: 'BarackObama',
      verified: true,
    });
    expect(data!.stats).toBe('💬 58.1K · 🔁 1.2M · ❤️ 3.4M');
    expect(data!.timestamp).toBe(1502582769);
  });

  it('Twitter text tweet and profile', async () => {
    const tweet = await resolve('https://twitter.com/jack/status/20', {
      'https://api.fxtwitter.com/jack/status/20': 'fxtwitter-text.json',
    });
    expect(tweet.data!.description).toBe('just setting up my twttr');
    const user = await resolve('https://x.com/jack', {
      'https://api.fxtwitter.com/jack': 'fxtwitter-user.json',
    });
    expect(user.data!.author.handle).toBe('jack');
    expect(user.data!.fields?.find((f) => f.name === 'Followers')?.value).toBe(
      '12425126',
    );
  });

  it('Twitter possibly_sensitive marks the post NSFW', async () => {
    const [link] = findSnsLinks('https://x.com/a/status/1');
    const raw = JSON.parse(fixture('fxtwitter-photo.json'));
    raw.tweet.possibly_sensitive = true;
    const data = await link.provider.resolve(link.url, {
      json: () => Promise.resolve(raw),
      html: () => Promise.resolve(''),
    });
    expect(data!.nsfw).toBe(true);
  });

  it('TikTok via tnktok, including short links', async () => {
    const { data } = await resolve(
      'https://www.tiktok.com/@scout2015/video/6718335390845095173',
      {
        'https://tnktok.com/@scout2015/video/6718335390845095173':
          'tnktok.html',
        'https://tnktok.com/api/v1/statuses/6718335390845095173':
          'tnktok-status.json',
      },
    );
    expect(data).toMatchObject({
      author: { name: 'Scout, Suki & Stella', handle: 'scout2015' },
      videos: ['https://tnktok.com/generate/video/6718335390845095173.mp4'],
      themeColor: 0xff0050,
      // from the Mastodon-style status API
      stats: '❤️ 35.3K · 💬 5.7K · 🔁 1.5K',
      timestamp: 1564234358,
      thumbnail: 'https://tnktok.com/generate/pfp/53279706535428096',
    });
    expect(data!.author.verified).toBe(true); // "☑️" in display_name
    const short = await resolve('https://vm.tiktok.com/ZMabc123/', {
      'https://tnktok.com/t/ZMabc123': 'tnktok.html',
    });
    expect(short.data).not.toBeNull();
  });

  it('TikTok photo carousel: images, no video', async () => {
    const { data } = await resolve(
      'https://www.tiktok.com/@bootygangster690/photo/7335753580093164833',
      {
        'https://tnktok.com/@bootygangster690/photo/7335753580093164833':
          'tnktok-photo.html',
      },
    );
    expect(data!.images).toEqual(
      [0, 1, 2].map(
        (i) =>
          `https://tnktok.com/generate/image/7335753580093164833?index=${i}`,
      ),
    );
    expect(data!.videos).toEqual([]);
  });

  it('TikTok carousel over 4 images fetches the next pages', async () => {
    const page = (from: number, to: number) =>
      '<html><head>' +
      '<meta property="og:title" content="a (@a)"/>' +
      Array.from(
        { length: to - from },
        (_, k) =>
          `<meta property="og:image" content="https://tnktok.com/generate/image/1?index=${from + k}"/>`,
      ).join('') +
      '</head></html>';
    const pages: Record<string, string> = {
      'https://tnktok.com/@a/photo/1': page(0, 4),
      'https://tnktok.com/@a/photo/1?page=2': page(4, 8),
      'https://tnktok.com/@a/photo/1?page=3': page(8, 10),
    };
    const [link] = findSnsLinks('https://www.tiktok.com/@a/photo/1');
    const data = await link.provider.resolve(link.url, {
      json: () => Promise.reject(new Error('unused')),
      html: (u) => Promise.resolve(pages[u] ?? page(8, 10)),
    });
    expect(data!.images).toHaveLength(10);
    expect(data!.images![9]).toContain('index=9');
  });

  it('Reddit text post: title and body', async () => {
    const { data } = await resolve(
      'https://www.reddit.com/r/AskHistorians/comments/1yetk3v/x/',
      {
        'https://vxreddit.com/r/AskHistorians/comments/1yetk3v/x/':
          'vxreddit-text.html',
      },
    );
    expect(authorLine(data!)).toBe(
      '[**u/Spam4119**](https://www.reddit.com/user/Spam4119) on [r/AskHistorians](https://www.reddit.com/r/AskHistorians)',
    );
    expect(data!.title).toMatch(
      /^What is with the motif of an "Organ Grinder"\?/,
    );
    expect(data!.description).toMatch(/^What was this organ instrument/);
    expect(data!.stats).toBe('⬆️ 26 · 💬 2');
  });

  it('Reddit image post: picture in the gallery', async () => {
    const { data } = await resolve(
      'https://www.reddit.com/r/pics/comments/1yeukna/x/',
      {
        'https://vxreddit.com/r/pics/comments/1yeukna/x/':
          'vxreddit-image.html',
      },
    );
    expect(data).toMatchObject({
      title: 'Roof in nyc.',
      description: '',
      images: ['https://i.redd.it/yo9pokepk26i1.jpeg'],
    });
  });

  it('Reddit via vxReddit (placeholder og:title)', async () => {
    const { data } = await resolve(
      'https://old.reddit.com/r/pics/comments/92dd8/test_post_please_ignore/',
      {
        'https://vxreddit.com/r/pics/comments/92dd8/test_post_please_ignore/':
          'vxreddit.html',
      },
    );
    expect(data).toMatchObject({
      author: {
        name: 'u/qgyh2',
        url: 'https://www.reddit.com/user/qgyh2',
        context: { text: 'r/pics', url: 'https://www.reddit.com/r/pics' },
      },
      title: 'test post please ignore',
      stats: '⬆️ 21864 · 💬 2134',
      url: 'https://www.reddit.com/comments/92dd8',
    });
  });

  it('Bluesky via FxEmbed (fxbsky.app)', async () => {
    const { data } = await resolve(
      'https://bsky.app/profile/bsky.app/post/3lgu4lg6j2k2v',
      {
        'https://fxbsky.app/profile/bsky.app/post/3lgu4lg6j2k2v': 'fxbsky.html',
        'https://fxbsky.app/api/v1/statuses/66086667665511062056110658095410542166686607666766011810246900151566':
          'fxbsky-status.json',
      },
    );
    expect(data).toMatchObject({
      author: { name: 'Bluesky', handle: 'bsky.app' },
      description: 'this is how it feels to reach 30 MILLION users!!!',
      themeColor: 0x6363ff,
      stats: '💬 4.0K · 🔁 15.9K · ❤️ 210.6K',
      timestamp: 1738124455,
    });
    // The page has no og:image; the API supplies the post's picture.
    expect(data!.images).toHaveLength(1);
    expect(data!.thumbnail).toContain('cdn.bsky.app/img/avatar');
  });

  it('Bluesky falls back to oEmbed stats when the API fails', async () => {
    const [link] = findSnsLinks(
      'https://bsky.app/profile/bsky.app/post/3lgu4lg6j2k2v',
    );
    const data = await link.provider.resolve(link.url, {
      json: () => Promise.reject(new Error('down')),
      html: () => Promise.resolve(fixture('fxbsky.html')),
    });
    expect(data!.stats).toBe('💬 4.0K · 🔁 15.9K · ❤️ 210.6K');
  });

  it('Bilibili via fxbilibili keeps the user link, not the fixer one', async () => {
    const url = 'https://www.bilibili.com/video/BV1xx411c7mD';
    const { data } = await resolve(url, {
      'https://fxbilibili.seria.moe/video/BV1xx411c7mD': 'fxbilibili.html',
    });
    expect(data).toMatchObject({
      url,
      author: { name: '碧诗' },
      title: '字幕君交流场所',
      images: [], // transparent.png placeholder dropped
      videos: ['https://fxbilibili.seria.moe/clip/BV1xx411c7mD/62131.mp4'],
    });
  });

  it('Threads via fzthreads: real name, avatar, time, stats', async () => {
    const { data } = await resolve(
      'https://www.threads.net/@zuck/post/C2QBoRaRmR1',
      { 'https://fzthreads.com/@zuck/post/C2QBoRaRmR1': 'fzthreads.html' },
    );
    expect(data).toMatchObject({
      author: { name: 'Mark Zuckerberg', handle: 'zuck' },
      description: 'Some updates on our AI efforts',
      stats: '❤️ 12,294 · 💬 2,109 · 🔄 651 · ✈️ 0',
      timestamp: 1705599813,
    });
    expect(data!.thumbnail).toContain('cdninstagram.com');
    expect(data!.videos).toHaveLength(1);
  });

  // fzthreads has no route here, so this also covers the fallback.
  it('Threads falls back to FixThreads', async () => {
    const { data } = await resolve(
      'https://www.threads.com/@zuck/post/C2QBoRaRmR1',
      {
        'https://fixthreads.seria.moe/@zuck/post/C2QBoRaRmR1':
          'fixthreads.html',
      },
    );
    expect(data!.author).toMatchObject({ name: 'zuck', handle: 'zuck' });
    expect(data!.description).toBe('Some updates on our AI efforts');
    expect(data!.stats).toBe('❤️ 12,294 · 💬 2,109');
    expect(data!.videos).toHaveLength(1);
    expect(data!.images).toHaveLength(1);
  });

  it('HoYoLAB via fxhoyo', async () => {
    const { data } = await resolve('https://www.hoyolab.com/article/35036093', {
      'https://hoyo.studiobutter.io.vn/article/35036093': 'fxhoyo.html',
    });
    expect(data).toMatchObject({
      author: {
        name: 'TAGLIATELLE <3',
        url: 'https://www.hoyolab.com/accountCenter/postList?id=378663803',
      },
      platform: 'HoYoLAB · Honkai: Star Rail',
      timestamp: 1731997551,
      title: "THE DADDY'S HOME",
      url: 'https://www.hoyolab.com/article/35036093',
    });
    expect(data!.images).toHaveLength(2);
  });

  it('a page without OpenGraph data resolves to null', () => {
    expect(parseOgMeta('<html></html>').images).toEqual([]);
  });
});

/**
 * Backup backends: the primary has no route in the fake fetcher (so it
 * throws, like a dead fixer) and the next backend's real response is used.
 */
describe('fallback backends (fixtures from live responses, 2026-12-07)', () => {
  it('firstOf skips a backend that throws or finds nothing', async () => {
    const throws = {
      name: 'A',
      regex: /a/,
      resolve: () => Promise.reject(new Error('x')),
    };
    const empty = {
      name: 'A',
      regex: /a/,
      resolve: () => Promise.resolve(null),
    };
    const ok = {
      name: 'A',
      regex: /a/,
      resolve: () => Promise.resolve({ url: 'ok' } as any),
    };
    const chain = firstOf(throws, empty, ok);
    expect(chain.name).toBe('A');
    expect(await chain.resolve('a', {} as any)).toEqual({ url: 'ok' });
    expect(await firstOf(throws, empty).resolve('a', {} as any)).toBeNull();
  });

  it('firstOf skips a fixer error page (deleted post, login wall)', async () => {
    const page = (title: string, name = 'x') =>
      ({ title, author: { name }, description: '' }) as any;
    for (const bad of [
      page('', 'Threads • Log in'),
      page('Video Not Found', 'Error'),
      page('HoYoLAB Fetch Error'),
    ]) {
      const chain = firstOf(
        { name: 'A', regex: /a/, resolve: async () => bad },
        { name: 'B', regex: /a/, resolve: async () => page('real post') },
      );
      expect((await chain.resolve('a', {} as any))!.title).toBe('real post');
    }
  });

  it('Twitter → vxtwitter', async () => {
    const { data } = await resolve(
      'https://x.com/BarackObama/status/896523232098078720',
      {
        'https://api.vxtwitter.com/BarackObama/status/896523232098078720':
          'vxtwitter-photo.json',
      },
    );
    expect(data).toMatchObject({
      url: 'https://x.com/BarackObama/status/896523232098078720',
      author: { name: 'Barack Obama', handle: 'BarackObama' },
      stats: '💬 58.2K · 🔁 1.2M · ❤️ 3.4M',
      timestamp: 1502582769,
      images: ['https://pbs.twimg.com/media/DHEXH7RV0AAUwKj.jpg'],
      nsfw: false,
    });
  });

  it('TikTok → tiktokez (EmbedEZ) keeps the TikTok link', async () => {
    const url = 'https://www.tiktok.com/@scout2015/video/6718335390845095173';
    const { data } = await resolve(url, {
      'https://tiktokez.com/@scout2015/video/6718335390845095173':
        'tiktokez.html',
    });
    expect(data).toMatchObject({
      url,
      author: { name: 'Scout, Suki & Stella', handle: 'scout2015' },
    });
    expect(data!.videos).toHaveLength(1);
  });

  it('Reddit → redditez', async () => {
    const url =
      'https://www.reddit.com/r/pics/comments/92dd8/test_post_please_ignore/';
    const { data } = await resolve(url, {
      'https://redditez.com/r/pics/comments/92dd8/test_post_please_ignore/':
        'redditez.html',
    });
    expect(data).toMatchObject({
      url,
      author: {
        name: 'u/qgyh2',
        url: 'https://www.reddit.com/user/qgyh2',
        context: { text: 'r/pics', url: 'https://www.reddit.com/r/pics' },
      },
      title: 'test post please ignore',
    });
  });

  it('Bluesky → VixBluesky', async () => {
    const { data } = await resolve(
      'https://bsky.app/profile/bsky.app/post/3lgu4lg6j2k2v',
      { 'https://bskx.app/profile/bsky.app/post/3lgu4lg6j2k2v': 'bskx.html' },
    );
    expect(data).toMatchObject({
      author: { name: 'Bluesky', handle: 'bsky.app' },
      description: 'this is how it feels to reach 30 MILLION users!!!',
      timestamp: 1738124455,
    });
  });

  it('Bilibili → BiliFix → EmbedEZ', async () => {
    const url = 'https://www.bilibili.com/video/BV1xx411c7mD';
    const vx = await resolve(url, {
      'https://vxbilibili.com/video/BV1xx411c7mD': 'vxbilibili.html',
    });
    expect(vx.data).toMatchObject({ url, title: '字幕君交流場所', images: [] });
    expect(vx.data!.videos).toHaveLength(1);
    const ez = await resolve(url, {
      'https://bilibiliez.com/video/BV1xx411c7mD': 'bilibiliez.html',
    });
    expect(ez.data).toMatchObject({ url, author: { name: '碧诗' } });
  });
});

describe('FxSnsMessage card', () => {
  it('renders a tweet without raw markdown in links', async () => {
    const [link] = findSnsLinks(
      'https://x.com/BarackObama/status/896523232098078720',
    );
    const data = await link.provider.resolve(link.url, {
      json: () => Promise.resolve(JSON.parse(fixture('fxtwitter-photo.json'))),
      html: () => Promise.reject(new Error('unused')),
    });
    const [card] = FxSnsMessage(data!).map((c) => c.toJSON()) as any[];
    const text = JSON.stringify(card);
    expect(text).toContain(
      '**Barack Obama** ✅ ([@BarackObama](https://x.com/BarackObama))',
    );
    expect(text).toContain('-# 💬 58.1K · 🔁 1.2M · ❤️ 3.4M');
    expect(text).toContain(
      '-# 𝕏 · <t:1502582769:R> · [Link](https://x.com/BarackObama/status/896523232098078720)',
    );
    // No masked link may wrap a timestamp (Discord then shows it raw).
    expect(text).not.toMatch(/\[[^\]]*<t:/);
  });

  it('authorLine escapes markdown in names', () => {
    expect(
      authorLine({
        author: { name: 'a_*b*_', url: 'https://x' },
      } as any),
    ).toBe('[**a\\_\\*b\\*\\_**](https://x)');
  });
});

describe('NSFW guard', () => {
  const service = new SnsEmbedService({} as any, { user: null } as any);
  const data = {
    source: 'twitter',
    url: 'https://x.com/a/status/1',
    title: 't',
    description: 'd',
    themeColor: 1,
    author: { name: 'a', url: 'https://x.com/a' },
    images: ['https://pbs.twimg.com/media/a.jpg'],
    videos: ['https://video.twimg.com/a.mp4'],
    nsfw: true,
  };
  const json = (r: any) =>
    JSON.stringify(r.components.map((c: any) => c.toJSON()));

  it('drops media and warns in SFW channels', async () => {
    const check = jest.spyOn(service, 'checkVideoSize');
    const reply = await service.buildReply(data, { nsfwAllowed: false });
    expect(reply.files).toEqual([]);
    expect(check).not.toHaveBeenCalled();
    expect(json(reply)).not.toContain('a.jpg');
    expect(json(reply)).toContain(SnsEmbedConstants.NSFW_NOTICE);
  });

  it('oversized video is streamed from its URL instead of uploaded', async () => {
    jest.spyOn(service, 'checkVideoSize').mockResolvedValue(500 * 1024 * 1024);
    const reply = await service.buildReply(
      { ...data, nsfw: false },
      { nsfwAllowed: false },
    );
    expect(reply.files).toEqual([]);
    // In the gallery by URL: Discord streams it, no upload limit.
    expect(json(reply)).toContain(
      '{"media":{"url":"https://video.twimg.com/a.mp4"}}',
    );
    expect(json(reply)).toContain('a.jpg');
  });

  it('keeps media in NSFW channels', async () => {
    jest.spyOn(service, 'checkVideoSize').mockResolvedValue(1000);
    const reply = await service.buildReply(data, { nsfwAllowed: true });
    expect(reply.files).toHaveLength(1);
    expect(json(reply)).toContain('a.jpg');
  });

  it('allowsNsfw: nsfw channel, thread of one, DM; not a plain channel', () => {
    const thread = (parentNsfw: boolean) =>
      ({
        type: ChannelType.PublicThread,
        isThread: () => true,
        parent: { nsfw: parentNsfw },
      }) as any;
    expect(
      allowsNsfw({
        type: ChannelType.GuildText,
        nsfw: true,
        isThread: () => false,
      } as any),
    ).toBe(true);
    expect(
      allowsNsfw({
        type: ChannelType.GuildText,
        nsfw: false,
        isThread: () => false,
      } as any),
    ).toBe(false);
    expect(allowsNsfw(thread(true))).toBe(true);
    expect(allowsNsfw(thread(false))).toBe(false);
    expect(allowsNsfw({ type: ChannelType.DM } as any)).toBe(true);
    expect(allowsNsfw(null)).toBe(false);
  });
});

describe('TikWM (TikTok backup for region-restricted videos)', () => {
  const load = (n: string) =>
    JSON.parse(
      readFileSync(join(__dirname, '../fixtures/sns-embed', n), 'utf8'),
    ).data;

  it('video: author, text, stats, video with cover', () => {
    const e = tikwmToEmbed(
      load('tikwm-video.json'),
      'https://www.tiktok.com/@bevietnamese1/video/7716114232126835988',
    );
    expect(e.author).toMatchObject({
      name: 'Be Vietnamese',
      handle: 'bevietnamese1',
    });
    expect(e.description).toContain('Lần tới đi du lịch');
    expect(e.stats).toMatch(/^❤️ [\d.]+K · 💬 [\d.]+K · 🔁 [\d.]+K$/);
    expect(e.videos).toHaveLength(1);
    expect(e.videoThumbs![0]).toContain('tiktokcdn');
    expect(e.images).toEqual([]);
  });

  it('photo carousel: every image, no video', () => {
    const e = tikwmToEmbed(
      load('tikwm-photo.json'),
      'https://www.tiktok.com/@bootygangster690/photo/7335753580093164833',
    );
    expect(e.images!.length).toBeGreaterThan(1);
    expect(e.videos).toEqual([]);
  });

  it('chain: fxTikTok fails → TikWM answers', async () => {
    const data = await TiktokProvider.resolve(
      'https://www.tiktok.com/@bevietnamese1/video/7716114232126835988',
      {
        html: () => Promise.reject(new Error('404')),
        json: (u: string) =>
          u.includes('tikwm')
            ? Promise.resolve({ code: 0, data: load('tikwm-video.json') })
            : Promise.reject(new Error('404')),
      } as any,
    );
    expect(data?.author.handle).toBe('bevietnamese1');
  });
});

describe('Facebook (facebed)', () => {
  const html = readFileSync(
    join(__dirname, '../fixtures/sns-embed/facebed-post.html'),
    'utf8',
  );
  const url = 'https://www.facebook.com/100064521587252/posts/1574571481370223';

  it('matches the usual post link shapes', () => {
    for (const u of [
      url,
      'https://m.facebook.com/weibovietnam/posts/1574571481370223',
      'https://www.facebook.com/share/p/1AbCdEf/',
      'https://www.facebook.com/share/1EWtwGnZUZ/',
      'https://www.facebook.com/permalink.php?story_fbid=1&id=2',
      'https://www.facebook.com/groups/123/posts/456/',
    ])
      expect(findSnsLinks(u)[0]?.provider.name).toBe('Facebook');
  });

  it('reels and group feed links (multi_permalinks → /posts/)', async () => {
    const seen: string[] = [];
    const fetcher = {
      html: (u: string) => (seen.push(u), Promise.resolve(html)),
      json: () => Promise.reject(new Error('unused')),
    };
    for (const u of [
      'https://www.facebook.com/reel/1024237070740553',
      'https://www.facebook.com/groups/750279539095674/?multi_permalinks=2485484378908506&hoisted_section_header_type=recently_seen',
    ]) {
      const [link] = findSnsLinks(u);
      expect(link?.provider.name).toBe('Facebook');
      await link.provider.resolve(link.url, fetcher);
    }
    expect(seen).toEqual([
      'https://facebed.com/reel/1024237070740553',
      'https://facebed.com/groups/750279539095674/posts/2485484378908506',
    ]);
  });

  it('page, full text, image, time and stats from a live facebed page', async () => {
    const [link] = findSnsLinks(url);
    const e = await link.provider.resolve(url, {
      html: (u: string) => {
        expect(u).toBe(
          'https://facebed.com/100064521587252/posts/1574571481370223',
        );
        return Promise.resolve(html);
      },
      json: () => Promise.reject(new Error('unused')),
    });
    expect(e).toMatchObject({
      platform: 'Facebook',
      author: {
        name: 'Weibo Việt Nam',
        url: 'https://www.facebook.com/weibovietnam',
      },
      url: 'https://www.facebook.com/weibovietnam/posts/1574571481370223',
      stats: '👍 😢 12K · 💬 63 · 🔁 104',
      timestamp: dayjs('2026-12-08T21:44:12+07:00').unix(),
    });
    expect(e!.description).toContain('TIN BUỒN');
    expect(e!.images![0]).toContain('fbcdn.net');
  });

  const loginWall = (title: string, description: string) =>
    `<meta property="og:title" content="${title}"/><meta property="og:description" content="${description}"/>`;
  const LOGIN_EN = loginWall(
    'Log in or sign up to view',
    'See posts, photos and more on Facebook.',
  );
  // What Facebook itself served prod (a server in the Netherlands), 2026-12-24.
  const LOGIN_NL = loginWall(
    'Aanmelden of registreren om te bekijken',
    "Bekijk berichten, foto's en meer op Facebook.",
  );
  const SHARE = 'https://www.facebook.com/share/p/1L1ZYKotow/';
  /** facebed answers `facebed` in turn (null = down), Facebook `direct`. */
  const load = async (facebed: (string | null)[], direct: string) => {
    const calls: string[] = [];
    const data = await facebookProvider([0, 0]).resolve(SHARE, {
      html: (u: string) => {
        const { host } = new URL(u);
        calls.push(host);
        const page = host === 'facebed.com' ? facebed.shift() : direct;
        return page
          ? Promise.resolve(page)
          : Promise.reject(new Error('HTTP 530'));
      },
      json: () => Promise.reject(new Error('unused')),
    });
    return { data, calls };
  };

  it('a login wall, in any language, is not a card', async () => {
    const { data, calls } = await load(
      [LOGIN_EN, LOGIN_EN, LOGIN_EN],
      LOGIN_NL,
    );
    expect(data).toBeNull();
    expect(calls).toEqual([
      'facebed.com',
      'facebed.com',
      'facebed.com',
      'www.facebook.com',
    ]);
  });

  it('asks facebed again after a login wall or an outage', async () => {
    const { data, calls } = await load([LOGIN_EN, null, html], LOGIN_NL);
    expect(data).toMatchObject({ author: { name: 'Weibo Việt Nam' } });
    expect(data!.note).toBeUndefined();
    expect(calls).toHaveLength(3);
  });

  it("facebed down: Facebook's own preview, when it has the post", async () => {
    const preview =
      loginWall('SUPERWORLD', 'Doom') +
      '<meta property="og:image" content="https://scontent.fbcdn.net/a.jpg"/>';
    const { data } = await load([null, null, null], preview);
    expect(data).toMatchObject({
      author: { name: 'SUPERWORLD' },
      images: ['https://scontent.fbcdn.net/a.jpg'],
      note: expect.stringContaining('bản xem trước'),
    });
  });
});

describe('Instagram (uuinstagram)', () => {
  const page =
    '<meta name="twitter:title" content="@peko.hello"/><meta property="og:site_name" content="InstaFix"/><meta property="og:description" content="Marin top 💖"/><meta property="og:video" content="/videos/Dbrnw4ujxk2/1"/>';

  it('caption, author and carousel slides sorted into images and videos', async () => {
    const { instagramProvider } =
      await import('../../src/features/sns-embed/providers/instagram.provider');
    const cdn: Record<string, string> = {
      '1': 'https://scontent.cdninstagram.com/a.jpg?x=1',
      '2': 'https://scontent.cdninstagram.com/b.mp4?x=2',
    };
    const ig = instagramProvider((u) =>
      Promise.resolve(cdn[u.split('/').pop()!] ?? null),
    );
    const url =
      'https://www.instagram.com/p/Dbrnw4ujxk2/?jplx=NW1xeXQ3MGl5aTly';
    expect(findSnsLinks(url)[0]?.provider.name).toBe('Instagram');
    const e = await ig.resolve(url, {
      html: (u: string) => {
        expect(u).toBe('https://uuinstagram.com/p/Dbrnw4ujxk2/');
        return Promise.resolve(page);
      },
      json: () => Promise.reject(new Error('unused')),
    });
    expect(e).toMatchObject({
      platform: 'Instagram',
      author: {
        name: 'peko.hello',
        url: 'https://www.instagram.com/peko.hello/',
      },
      description: 'Marin top 💖',
      images: [cdn['1']],
      videos: [cdn['2']],
      order: ['image', 'video'],
    });
    const { orderedMedia } = await import('../../src/features/sns-embed/types');
    expect(
      orderedMedia({
        order: ['image', 'video', 'image'],
        images: ['i1', 'i2'],
        videos: ['v1'],
      }),
    ).toEqual(['i1', 'v1', 'i2']);
  });

  it('matches reels too', () => {
    expect(
      findSnsLinks('https://www.instagram.com/reel/C1a2B3c4D5e/')[0]?.provider
        .name,
    ).toBe('Instagram');
  });
});

import { ChannelType } from 'discord.js';
import { readFileSync } from 'fs';
import { join } from 'path';
import { PixivConstants } from '../../src/features/pixiv/pixiv.constants';
import {
  phixivPageUrls,
  PixivIllustMessage,
  pixivImageUrls,
} from '../../src/features/pixiv/pixiv.embeds';
import { PixivEvents } from '../../src/features/pixiv/pixiv.events';
import { PixivProvider } from '../../src/features/pixiv/pixiv.provider';

const load = (n: string) =>
  JSON.parse(readFileSync(join(__dirname, '../fixtures/pixiv', n), 'utf8'));
const illustRes = load('illust.json'); // pixiv ajax, illust 152804742 (3 pages)
const pagesRes = load('pages.json');
const json = (c: any[]) => JSON.stringify(c.map((x) => x.toJSON()));

describe('pixiv (ajax API)', () => {
  it('matches artwork links in the usual shapes', () => {
    for (const url of [
      'https://www.pixiv.net/artworks/152804742',
      'https://www.pixiv.net/en/artworks/152804742',
      'pixiv.net/i/152804742',
      'https://www.pixiv.net/member_illust.php?mode=medium&illust_id=152804742',
    ])
      expect(url.match(PixivConstants.PIXIV_ILLUST_URL_REGEX)?.[1]).toBe(
        '152804742',
      );
  });

  it('fetches pages for multi-page works', async () => {
    const get = jest.fn((url: string) =>
      Promise.resolve({
        data: url.includes('/pages') ? pagesRes : illustRes,
      }),
    );
    const events = new PixivEvents({ get } as any, {} as any, {} as any);
    const result = await events.fetchIllust('152804742');
    expect(get.mock.calls.map((c) => c[0])).toEqual([
      PixivConstants.ILLUST_API('152804742'),
      PixivConstants.PAGES_API('152804742'),
    ]);
    expect(result!.pages).toHaveLength(3);
    expect(pixivImageUrls(result!.illust, result!.pages)).toEqual(
      pagesRes.body.map((p: any) =>
        p.urls.regular.replace('i.pximg.net', PixivConstants.PROXY_IMG_DOMAIN),
      ),
    );
  });

  it('returns null when pixiv answers with an error', async () => {
    const events = new PixivEvents(
      {
        get: () =>
          Promise.resolve({ data: { error: true, message: '', body: [] } }),
      } as any,
      {} as any,
      {} as any,
    );
    expect(await events.fetchIllust('1')).toBeNull();
  });

  it('renders title, author and every page', () => {
    const out = json(PixivIllustMessage(illustRes.body, pagesRes.body));
    expect(out).toContain('非公式ファンアート');
    expect(out).toContain('色素');
    expect(out).toContain('#Stage 1 Ascension');
    expect(out.match(/pximg\.jackli\.dev/g)).toHaveLength(3);
  });

  it('stats and footer use the shared card, not embed fields', () => {
    const out = json(PixivIllustMessage(illustRes.body, pagesRes.body));
    expect(out).toContain('-# 👁️ 30.6K · ❤️ 4.4K · 🔖 5.4K · 💬 22 · 🖼️ 3');
    expect(out).toContain('([@iro2019](https://www.pixiv.net/users/19517828))');
    expect(out).toContain(
      '-# Pixiv · <t:1796310000:R> · [Link](https://www.pixiv.net/artworks/152804742)',
    );
    expect(out).not.toContain('Views');
  });

  it('falls back to the phixiv page when the API refuses', async () => {
    const html = readFileSync(
      join(__dirname, '../fixtures/pixiv/phixiv.html'),
      'utf8',
    );
    const get = jest.fn((url: string) =>
      url.includes('phixiv')
        ? Promise.resolve({ data: html })
        : Promise.resolve({ data: { error: true, message: '', body: [] } }),
    );
    const events = new PixivEvents({ get } as any, {} as any, {} as any);
    expect(await events.fetchIllust('152804742')).toBeNull();
    const card = await events.fetchPhixiv('152804742');
    expect(card).toMatchObject({
      title: '非公式ファンアート',
      author: { name: '色素' },
      url: 'https://www.pixiv.net/artworks/152804742',
      nsfw: true, // unknown rating: hidden outside NSFW channels
    });
    expect(card!.images![0]).toContain('phixiv.net/i/');
  });

  it('R-18 work: hides images when asked and says why', () => {
    const r18 = { ...illustRes.body, xRestrict: 1 };
    const out = json(
      PixivIllustMessage(r18, pagesRes.body, { hideMedia: true }),
    );
    expect(out).not.toContain('pximg');
    expect(out).toContain('NSFW');
    expect(json(PixivIllustMessage(r18, pagesRes.body))).toContain('R-18');
  });
});

describe('PixivProvider (Telegram)', () => {
  it('ajax API with pages, Referer header sent', async () => {
    const json = jest.fn((url: string, headers?: Record<string, string>) => {
      expect(headers?.Referer).toBe('https://www.pixiv.net/');
      return Promise.resolve(url.includes('/pages') ? pagesRes : illustRes);
    });
    const data = await PixivProvider.resolve(
      'https://www.pixiv.net/artworks/152804742',
      { json, html: () => Promise.reject(new Error('unused')) },
    );
    expect(data).toMatchObject({ title: '非公式ファンアート', nsfw: false });
    expect(data!.images).toHaveLength(3);
  });

  it('falls back to phixiv when the API refuses', async () => {
    const html = readFileSync(
      join(__dirname, '../fixtures/pixiv/phixiv.html'),
      'utf8',
    );
    const data = await PixivProvider.resolve(
      'https://www.pixiv.net/artworks/152804742',
      {
        json: () => Promise.resolve({ error: true, message: '', body: [] }),
        html: () => Promise.resolve(html),
      },
    );
    expect(data).toMatchObject({ author: { name: '色素' }, nsfw: true });
  });
});

describe('login-only (R-18) works', () => {
  const html = readFileSync(
    join(__dirname, '../fixtures/pixiv/phixiv.html'),
    'utf8',
  );

  it('phixivPageUrls: one URL per page from the og:image', () => {
    const urls = phixivPageUrls(html, 3);
    expect(urls).toHaveLength(3);
    expect(urls[0]).toContain('_p0_');
    expect(urls[2]).toBe(urls[0].replace('_p0_', '_p2_'));
  });

  it('API hides the images → pages come from phixiv', async () => {
    const hidden = {
      ...illustRes,
      body: { ...illustRes.body, xRestrict: 1, urls: {} },
    };
    const data = await PixivProvider.resolve(
      'https://www.pixiv.net/artworks/152804742',
      {
        json: (url: string) =>
          Promise.resolve(
            url.includes('/pages')
              ? { error: true, message: '', body: [] }
              : hidden,
          ),
        html: () => Promise.resolve(html),
      },
    );
    expect(data).toMatchObject({ nsfw: true });
    expect(data!.images).toHaveLength(3);
    expect(data!.images![1]).toMatch(
      /^https:\/\/pximg\.jackli\.dev\/img-master\/.*_p1_/,
    );
  });
});

describe('pixiv auto embed', () => {
  it('does nothing where auto embed is off', async () => {
    const get = jest.fn();
    const isEnabled = jest.fn().mockResolvedValue(false);
    const events = new PixivEvents(
      { get } as any,
      {} as any,
      { isEnabled } as any,
    );
    const channel = { type: ChannelType.GuildText, id: 'c' };
    await events.onPixivMessage([
      {
        author: {},
        channel,
        content: 'https://www.pixiv.net/artworks/152804742',
      },
    ] as any);
    expect(isEnabled).toHaveBeenCalledWith(channel);
    expect(get).not.toHaveBeenCalled();
  });
});

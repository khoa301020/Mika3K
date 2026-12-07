import { readFileSync } from 'fs';
import { join } from 'path';
import { tweetToEmbed } from '../../src/features/sns-embed/providers/twitter.provider';
import {
  albumBatches,
  SnsEmbedTelegramHandler,
} from '../../src/features/sns-embed/sns-embed.telegram';
import {
  platformLabel,
  snsTelegramView,
  TG_CAPTION_LIMIT,
  timeTag,
} from '../../src/features/sns-embed/sns-embed.telegram.view';
import { dayjs } from '../../src/shared/utils/datetime.util';
import { IFxEmbed } from '../../src/features/sns-embed/types';

const tweet = tweetToEmbed(
  JSON.parse(
    readFileSync(
      join(__dirname, '../fixtures/sns-embed/fxtwitter-photo.json'),
      'utf8',
    ),
  ).tweet,
);

const base: IFxEmbed = {
  source: 'reddit',
  platform: 'Reddit',
  url: 'https://www.reddit.com/comments/1',
  title: 'A <b> title',
  description: 'body & more',
  themeColor: 0,
  author: {
    name: 'u/a',
    url: 'https://www.reddit.com/user/a',
    context: { text: 'r/b', url: 'https://www.reddit.com/r/b' },
  },
};

const NOW = dayjs.unix(1796612508); // fixed "today" for the time tag

describe('snsTelegramView', () => {
  it('tweet: [date] author, stats as copy buttons, "Mở trên X", photo', () => {
    const v = snsTelegramView(tweet, NOW);
    expect(v.text.split('\n')[0]).toBe(
      '[<tg-time unix="1502582769">13/08/2017</tg-time>] <b>Barack Obama</b> ✅ (<a href="https://x.com/BarackObama">@BarackObama</a>)',
    );
    expect(v.text).not.toContain('58.1K'); // stats are buttons now
    expect(v.keyboard).toEqual([
      [
        { text: '💬 58.1K', copy_text: { text: '💬 58.1K' } },
        { text: '🔁 1.2M', copy_text: { text: '🔁 1.2M' } },
        { text: '❤️ 3.4M', copy_text: { text: '❤️ 3.4M' } },
      ],
      [
        {
          text: 'Mở trên X',
          url: 'https://x.com/BarackObama/status/896523232098078720',
        },
      ],
    ]);
    expect(v.media).toEqual([
      {
        type: 'photo',
        url: 'https://pbs.twimg.com/media/DHEXH7RV0AAUwKj.jpg?name=orig',
      },
    ]);
    expect(v.spoiler).toBe(false);
  });

  it("today's post shows the time, older ones the date", () => {
    expect(timeTag(NOW.unix() - 60, NOW)).toMatch(/>\d\d:\d\d</);
    expect(timeTag(1502582769, NOW)).toContain('>13/08/2017<');
  });

  it('body in a blockquote, expandable when long', () => {
    expect(snsTelegramView(base).text).toContain(
      '<blockquote>body &amp; more</blockquote>',
    );
    const long = snsTelegramView({ ...base, description: 'x'.repeat(400) });
    expect(long.text).toContain('<blockquote expandable>');
  });

  it('escapes HTML and links author context (Reddit)', () => {
    const v = snsTelegramView(base);
    expect(v.text).toContain(
      '<a href="https://www.reddit.com/user/a"><b>u/a</b></a> on <a href="https://www.reddit.com/r/b">r/b</a>',
    );
    expect(v.text).toContain('<b>A &lt;b&gt; title</b>');
  });

  it('pixiv: tags in their own quote before the caption, 🏷️ and no #', () => {
    const v = snsTelegramView({
      ...base,
      source: 'pixiv',
      platform: 'Pixiv (phixiv)',
      description: 'caption',
      tags: ['Fate/GrandOrder', 'Stage 1 Ascension'],
    });
    expect(v.text).toContain(
      '<blockquote expandable>🏷️ Fate/GrandOrder  🏷️ Stage 1 Ascension</blockquote>\n<blockquote>caption</blockquote>',
    );
    expect(v.text).not.toContain('#');
    expect(v.keyboard.at(-1)![0]).toMatchObject({ text: 'Mở trên Pixiv' });
  });

  it('X profile "Joined <date>" stays in the text, not a button', () => {
    const v = snsTelegramView({ ...base, stats: '📅 Joined <t:0:D>' });
    expect(v.text).toContain('📅 Joined 01/01/1970');
    expect(v.keyboard).toHaveLength(1);
  });

  it('HoYoLAB button names the site, not the game', () => {
    expect(
      platformLabel({ ...base, platform: 'HoYoLAB · Honkai: Star Rail' }),
    ).toBe('HoYoLAB');
  });

  it('turns Discord markdown and timestamps into plain text', () => {
    const v = snsTelegramView({
      ...base,
      description: '> **[Quoting](https://x.com/q)** at <t:0:R>',
    });
    expect(v.text).toContain(
      '&gt; Quoting (https://x.com/q) at 01/01/1970 07:00',
    );
  });

  it('keeps a caption with media under 1024 characters', () => {
    const v = snsTelegramView({
      ...base,
      description: '&'.repeat(5000),
      images: ['https://i/1.jpg'],
    });
    expect(v.text.length).toBeLessThanOrEqual(TG_CAPTION_LIMIT);
    expect(v.text).toContain('…');
    expect(v.text).not.toMatch(/&am…|&a…|&…/); // no entity cut in half
  });

  it('NSFW posts keep their media but are marked spoiler; videos first', () => {
    const v = snsTelegramView({
      ...base,
      nsfw: true,
      images: ['https://i/1.jpg'],
      videos: ['https://v/1.mp4'],
    });
    expect(v.spoiler).toBe(true);
    expect(v.media.map((m) => m.type)).toEqual(['video', 'photo']);
  });
});

describe('SnsEmbedTelegramHandler', () => {
  const sns = { resolve: jest.fn() };
  const settings = { nsfwBlur: jest.fn().mockResolvedValue(true) };
  const handler = new SnsEmbedTelegramHandler(
    {} as any,
    sns as any,
    settings as any,
  );
  const ctx = () => ({
    replyWithPhoto: jest.fn().mockResolvedValue(undefined),
    replyWithVideo: jest.fn().mockResolvedValue(undefined),
    replyWithMediaGroup: jest.fn().mockResolvedValue(undefined),
    reply: jest.fn().mockResolvedValue(undefined),
    answerCallbackQuery: jest.fn().mockResolvedValue(undefined),
    editMessageReplyMarkup: jest.fn().mockResolvedValue(undefined),
  });
  const view = (media: any[]) => ({
    text: 't',
    media,
    spoiler: true,
    url: 'https://post',
    keyboard: [[{ text: 'Mở trên X', url: 'https://post' }]],
  });

  it('one photo → replyWithPhoto with spoiler flag and buttons', async () => {
    const c = ctx();
    await handler.send(
      c as any,
      5,
      view([{ type: 'photo', url: 'https://i/1.jpg' }]),
    );
    expect(c.replyWithPhoto).toHaveBeenCalledWith(
      'https://i/1.jpg',
      expect.objectContaining({
        caption: 't',
        has_spoiler: true,
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: 'Mở trên X', url: 'https://post' }]],
        },
      }),
    );
  });

  it('several items → first one only, "Xem album" beside "Mở trên"', async () => {
    const c = ctx();
    await handler.send(
      c as any,
      5,
      view([
        { type: 'video', url: 'https://v/1.mp4' },
        { type: 'photo', url: 'https://i/2.jpg' },
      ]),
      1,
    );
    expect(c.replyWithMediaGroup).not.toHaveBeenCalled();
    const [url, opts] = c.replyWithVideo.mock.calls[0];
    expect(url).toBe('https://v/1.mp4');
    expect(opts.reply_markup.inline_keyboard).toEqual([
      [
        { text: 'Mở trên X', url: 'https://post' },
        { text: '🖼️ Xem album (2)', callback_data: 'sns:album:1' },
      ],
    ]);
  });

  it('falls back to text when Telegram cannot fetch the media', async () => {
    const c = ctx();
    c.replyWithVideo.mockRejectedValue(
      new Error('failed to get HTTP URL content'),
    );
    await handler.send(
      c as any,
      5,
      view([{ type: 'video', url: 'https://v/huge.mp4' }]),
    );
    expect(c.reply).toHaveBeenCalledWith(
      't',
      expect.objectContaining({ parse_mode: 'HTML' }),
    );
  });

  it('"Xem album": every media item, no caption, then the button goes', async () => {
    sns.resolve.mockResolvedValue({
      ...base,
      images: ['https://i/1.jpg', 'https://i/2.jpg'],
    });
    const c: any = {
      ...ctx(),
      callbackQuery: {
        message: {
          message_id: 9,
          chat: { id: 1 },
          reply_to_message: {
            text: 'look https://www.reddit.com/r/b/comments/1/x/',
          },
          reply_markup: {
            inline_keyboard: [
              [
                { text: 'Mở trên Reddit', url: 'https://post' },
                { text: '🖼️ Xem album (2)', callback_data: 'sns:album:0' },
              ],
            ],
          },
        },
      },
    };
    await handler.sendAlbum(c, 0);
    const [items, opts] = c.replyWithMediaGroup.mock.calls[0];
    expect(items.map((i: any) => i.media)).toEqual([
      'https://i/1.jpg',
      'https://i/2.jpg',
    ]);
    expect(items.every((i: any) => i.caption === undefined)).toBe(true);
    expect(opts.reply_parameters).toMatchObject({ message_id: 9 });
    expect(c.editMessageReplyMarkup).toHaveBeenCalledWith({
      reply_markup: {
        inline_keyboard: [[{ text: 'Mở trên Reddit', url: 'https://post' }]],
      },
    });
  });
});

describe('albumBatches', () => {
  const n = (k: number) => Array.from({ length: k }, (_, i) => i);
  it('17 → 10 + 7, in order', () => {
    expect(albumBatches(n(17)).map((b) => b.length)).toEqual([10, 7]);
    expect(albumBatches(n(17)).flat()).toEqual(n(17));
  });
  it('a lone last item borrows one (11 → 9 + 2, 21 → 10 + 9 + 2)', () => {
    expect(albumBatches(n(11)).map((b) => b.length)).toEqual([9, 2]);
    expect(albumBatches(n(21)).map((b) => b.length)).toEqual([10, 9, 2]);
    expect(albumBatches(n(21)).flat()).toEqual(n(21));
  });
});

describe('album retry', () => {
  const handler = new SnsEmbedTelegramHandler({} as any, {} as any, {} as any);
  it('retries a failed album and keeps going', async () => {
    const replyWithMediaGroup = jest
      .fn()
      .mockRejectedValueOnce({ description: 'failed to get HTTP URL content' })
      .mockResolvedValue(undefined);
    const ok = await handler.sendBatch(
      { replyWithMediaGroup } as any,
      [1, 2],
      9,
      2,
    );
    expect(ok).toBe(true);
    expect(replyWithMediaGroup).toHaveBeenCalledTimes(2);
  }, 10_000);

  it('gives up after the last attempt', async () => {
    const replyWithMediaGroup = jest
      .fn()
      .mockRejectedValue({ description: 'x', parameters: { retry_after: 0 } });
    expect(
      await handler.sendBatch({ replyWithMediaGroup } as any, [1, 2], 9, 1),
    ).toBe(false);
  });
});

describe('videos over 20 MB', () => {
  it('cover replaces a big video; the video becomes a button', async () => {
    const handler = new SnsEmbedTelegramHandler(
      {} as any,
      { checkVideoSize: () => Promise.resolve(400e6) } as any,
      {} as any,
    );
    const v = await handler.fitVideos({
      text: 't',
      media: [
        { type: 'video', url: 'https://v/big.mp4', thumb: 'https://t/c.jpg' },
      ],
      spoiler: false,
      url: 'https://post',
      keyboard: [[{ text: 'Mở trên X', url: 'https://post' }]],
    });
    expect(v.media).toEqual([{ type: 'photo', url: 'https://t/c.jpg' }]);
    expect(v.keyboard[0][1]).toEqual({
      text: '▶️ Video',
      url: 'https://v/big.mp4',
    });
  });

  it('leave the media and become a "▶️ Video" button', async () => {
    const sns = {
      checkVideoSize: jest.fn((u: string) =>
        Promise.resolve(u.includes('big') ? 400e6 : 5e6),
      ),
    };
    const handler = new SnsEmbedTelegramHandler(
      {} as any,
      sns as any,
      {} as any,
    );
    const v = await handler.fitVideos({
      text: 't',
      media: [
        { type: 'video', url: 'https://v/big.mp4' },
        { type: 'photo', url: 'https://i/1.jpg' },
      ],
      spoiler: false,
      url: 'https://post',
      keyboard: [[{ text: 'Mở trên X', url: 'https://post' }]],
    });
    expect(v.media).toEqual([{ type: 'photo', url: 'https://i/1.jpg' }]);
    expect(v.keyboard).toEqual([
      [
        { text: 'Mở trên X', url: 'https://post' },
        { text: '▶️ Video', url: 'https://v/big.mp4' },
      ],
    ]);
  });
});

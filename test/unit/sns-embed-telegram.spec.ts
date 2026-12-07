import { readFileSync } from 'fs';
import { join } from 'path';
import { tweetToEmbed } from '../../src/features/sns-embed/providers/twitter.provider';
import { SnsEmbedTelegramHandler } from '../../src/features/sns-embed/sns-embed.telegram';
import {
  snsTelegramView,
  TG_CAPTION_LIMIT,
} from '../../src/features/sns-embed/sns-embed.telegram.view';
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

describe('snsTelegramView', () => {
  it('tweet: author with handle, text, stats, footer and the photo', () => {
    const v = snsTelegramView(tweet);
    expect(v.text.split('\n')[0]).toBe(
      '<b>Barack Obama</b> ✅ (<a href="https://x.com/BarackObama">@BarackObama</a>)',
    );
    expect(v.text).toContain('💬 58.1K · 🔁 1.2M · ❤️ 3.4M');
    expect(v.text).toContain(
      '<i>𝕏 · 13/08/2017 07:06 · <a href="https://x.com/BarackObama/status/896523232098078720">Link</a></i>',
    );
    expect(v.media).toEqual([
      {
        type: 'photo',
        url: 'https://pbs.twimg.com/media/DHEXH7RV0AAUwKj.jpg?name=orig',
      },
    ]);
    expect(v.spoiler).toBe(false);
  });

  it('escapes HTML and links author context (Reddit)', () => {
    const v = snsTelegramView(base);
    expect(v.text).toContain(
      '<a href="https://www.reddit.com/user/a"><b>u/a</b></a> on <a href="https://www.reddit.com/r/b">r/b</a>',
    );
    expect(v.text).toContain('A &lt;b&gt; title');
    expect(v.text).toContain('body &amp; more');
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

describe('SnsEmbedTelegramHandler.send', () => {
  const handler = new SnsEmbedTelegramHandler({} as any, {} as any);
  const ctx = () => ({
    replyWithPhoto: jest.fn().mockResolvedValue(undefined),
    replyWithVideo: jest.fn().mockResolvedValue(undefined),
    replyWithMediaGroup: jest.fn().mockResolvedValue(undefined),
    reply: jest.fn().mockResolvedValue(undefined),
  });

  it('one photo → replyWithPhoto with spoiler flag', async () => {
    const c = ctx();
    await handler.send(c as any, 5, {
      text: 't',
      media: [{ type: 'photo', url: 'https://i/1.jpg' }],
      spoiler: true,
      url: 'https://post',
    });
    expect(c.replyWithPhoto).toHaveBeenCalledWith(
      'https://i/1.jpg',
      expect.objectContaining({
        caption: 't',
        has_spoiler: true,
        parse_mode: 'HTML',
      }),
    );
  });

  it('several items → one album, caption on the first', async () => {
    const c = ctx();
    await handler.send(c as any, 5, {
      text: 't',
      media: [
        { type: 'video', url: 'https://v/1.mp4' },
        { type: 'photo', url: 'https://i/2.jpg' },
      ],
      spoiler: false,
      url: 'https://post',
    });
    const [items] = c.replyWithMediaGroup.mock.calls[0];
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ type: 'video', caption: 't' });
    expect(items[1].caption).toBeUndefined();
  });

  it('falls back to text when Telegram cannot fetch the media', async () => {
    const c = ctx();
    c.replyWithVideo.mockRejectedValue(
      new Error('failed to get HTTP URL content'),
    );
    await handler.send(c as any, 5, {
      text: 't',
      media: [{ type: 'video', url: 'https://v/huge.mp4' }],
      spoiler: false,
      url: 'https://post',
    });
    expect(c.reply).toHaveBeenCalledWith(
      't',
      expect.objectContaining({
        parse_mode: 'HTML',
        // previews the post, not the author's page
        link_preview_options: { url: 'https://post' },
      }),
    );
  });
});

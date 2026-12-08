import { readFileSync } from 'fs';
import { join } from 'path';
import { tweetToEmbed } from '../../src/features/sns-embed/providers/twitter.provider';
import {
  richDate,
  snsTelegramRich,
} from '../../src/features/sns-embed/sns-embed.telegram.rich';
import { SnsEmbedTelegramHandler } from '../../src/features/sns-embed/sns-embed.telegram';
import { IFxEmbed } from '../../src/features/sns-embed/types';

const tweet = tweetToEmbed(
  JSON.parse(
    readFileSync(
      join(__dirname, '../fixtures/sns-embed/fxtwitter-photo.json'),
      'utf8',
    ),
  ).tweet,
);

const post: IFxEmbed = {
  source: 'pixiv',
  platform: 'Pixiv',
  url: 'https://www.pixiv.net/artworks/1',
  title: 'A <title>',
  description: 'caption & more',
  tags: ['Fate/GrandOrder', 'Stage 1 Ascension'],
  themeColor: 0,
  author: { name: '色素', handle: 'iro', url: 'https://www.pixiv.net/users/1' },
  stats: '👁️ 1K · ❤️ 2',
  timestamp: 1502582769,
  images: ['https://i/1.jpg', 'https://i/2.jpg'],
  nsfw: true,
};

describe('snsTelegramRich (Bot API 10.1 rich message)', () => {
  it('date text is a real date, never the raw unix time', () => {
    expect(richDate(1502582769)).toBe(
      '<tg-time unix="1502582769" format="d">13/08/2017</tg-time>',
    );
  });

  it('tweet: author · date, photo, quote, stats footer, "Mở trên X"', () => {
    const html = snsTelegramRich(tweet);
    expect(html.split('\n')[0]).toBe(
      '<p><b>Barack Obama</b> ✅ <a href="https://x.com/BarackObama">@BarackObama</a> · <tg-time unix="1502582769" format="d">13/08/2017</tg-time></p>',
    );
    expect(html).toContain('<img src="https://pbs.twimg.com/media/');
    expect(html).toContain('<footer>💬 58.1K · 🔁 1.2M · ❤️ 3.4M</footer>');
    expect(html).toContain(
      '<tg-button-row><tg-button type="url" url="https://x.com/BarackObama/status/896523232098078720">Mở trên X</tg-button></tg-button-row>',
    );
  });

  it('pixiv: escaped title, slideshow, spoiler, tags quote before caption', () => {
    const html = snsTelegramRich(post, { spoiler: true });
    expect(html).toContain('<h3>A &lt;title&gt;</h3>');
    expect(html).toContain(
      '<tg-slideshow><img src="https://i/1.jpg" tg-spoiler/><img src="https://i/2.jpg" tg-spoiler/></tg-slideshow>',
    );
    expect(html).toContain(
      '<blockquote expandable>🏷️ Fate/GrandOrder  🏷️ Stage 1 Ascension</blockquote>\n<blockquote>caption &amp; more</blockquote>',
    );
    expect(html).not.toContain('#');
  });

  it('no stats → no footer; X profile "Joined" date stays a date', () => {
    expect(snsTelegramRich({ ...post, stats: undefined })).not.toContain(
      '<footer>',
    );
    expect(snsTelegramRich({ ...post, stats: '📅 Joined <t:0:D>' })).toContain(
      '<footer>📅 Joined <tg-time unix="0" format="d">01/01/1970</tg-time></footer>',
    );
  });

  it('video over 20 MB: cover in its place and a "▶️ Video" button', () => {
    const html = snsTelegramRich(
      {
        ...post,
        images: [],
        videos: ['https://v/big.mp4'],
        videoThumbs: ['https://t/cover.jpg'],
      },
      { tooBigVideos: ['https://v/big.mp4'] },
    );
    expect(html).toContain('<img src="https://t/cover.jpg"/>');
    expect(html).not.toContain('<video');
    expect(html).toContain(
      '<tg-button type="url" url="https://v/big.mp4">▶️ Video</tg-button>',
    );
  });

  it('noMedia drops every media item', () => {
    expect(snsTelegramRich(post, { noMedia: true })).not.toMatch(
      /<img|<video|tg-slideshow/,
    );
  });
});

describe('SnsEmbedTelegramHandler.sendRich', () => {
  const handler = new SnsEmbedTelegramHandler(
    {} as any,
    { checkVideoSize: () => Promise.resolve(1e6) } as any,
    {} as any,
  );

  it('retries without media when Telegram refuses it', async () => {
    const sendRichMessage = jest
      .fn()
      .mockRejectedValueOnce({
        description: 'RICH_MESSAGE_VIDEO_NO_MEDIA_FOUND',
      })
      .mockResolvedValue({});
    const ctx: any = { chat: { id: 5 }, api: { sendRichMessage } };
    expect(await handler.sendRich(ctx, 9, post, true)).toBe(true);
    expect(sendRichMessage).toHaveBeenCalledTimes(2);
    const [chat, rich, other] = sendRichMessage.mock.calls[1];
    expect(chat).toBe(5);
    expect(rich.html).not.toContain('<img');
    expect(other.reply_parameters.message_id).toBe(9);
  });

  it('blur off in this chat → no spoiler even on NSFW', async () => {
    const sendRichMessage = jest.fn().mockResolvedValue({});
    await handler.sendRich(
      { chat: { id: 5 }, api: { sendRichMessage } } as any,
      9,
      post,
      false,
    );
    expect(sendRichMessage.mock.calls[0][1].html).not.toContain('tg-spoiler');
  });
});

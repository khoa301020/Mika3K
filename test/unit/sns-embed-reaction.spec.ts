import { ChannelType } from 'discord.js';
import { readFileSync } from 'fs';
import { Context } from 'grammy';
import { join } from 'path';
import { SnsEmbedEvents } from '../../src/features/sns-embed/sns-embed.events';
import { SnsEmbedService } from '../../src/features/sns-embed/sns-embed.service';
import { SnsEmbedTelegramHandler } from '../../src/features/sns-embed/sns-embed.telegram';
import { IFxEmbed } from '../../src/features/sns-embed/types';

const video = readFileSync(
  join(__dirname, '../fixtures/sns-embed/fzthreads.html'),
  'utf8',
);
/** The same post without its media, as the fixer serves a text-only one. */
const textOnly = video.replace(
  /<meta[^>]*(?:og:video|og:image|twitter:player|twitter:image)[^>]*>/g,
  '',
);
const withImage = (url: string) =>
  textOnly.replace(
    '</head>',
    `<meta property="og:image" content="${url}"></head>`,
  );
const AVATAR = 'https://scontent.cdninstagram.com/v/t51.2885-19/1_n.jpg';
const PHOTO = 'https://scontent.cdninstagram.com/v/t51.2885-15/2_n.jpg';
const THREADS = 'https://www.threads.net/@zuck/post/C2QBoRaRmR1';

/** Pages by host; any other host is down. */
const service = (pages: Record<string, string>) => {
  const get = (url: string) => {
    const page = pages[new URL(url).host];
    return page
      ? Promise.resolve({ data: page })
      : Promise.reject(new Error('down'));
  };
  return new SnsEmbedService({ get } as any, {} as any);
};

async function onDiscord(
  content: string,
  pages: Record<string, string>,
  autoEmbed = true,
) {
  const sns = service(pages);
  const cards: IFxEmbed[] = [];
  jest.spyOn(sns, 'buildReply').mockImplementation((data) => {
    cards.push(data);
    return Promise.resolve({});
  });
  const reactions: string[] = [];
  const suppressEmbeds = jest.fn().mockResolvedValue(undefined);
  await new SnsEmbedEvents(sns, {
    isEnabled: () => Promise.resolve(autoEmbed),
  } as any).onSnsMessage([
    {
      content,
      author: {},
      channel: { type: ChannelType.GuildText, isThread: () => false },
      reply: () => Promise.resolve({}),
      react: (emoji: string) => Promise.resolve(reactions.push(emoji)),
      suppressEmbeds,
    },
  ] as any);
  return { cards, reactions, suppressed: suppressEmbeds.mock.calls.length > 0 };
}

async function onTelegram(text: string, pages: Record<string, string>) {
  const sns = service(pages);
  jest.spyOn(sns, 'checkVideoSize').mockResolvedValue(1);
  let middleware: any;
  const telegram = {
    enabled: true,
    use: (c: any) => (middleware = c.middleware()),
  };
  const settings = { nsfwBlur: () => Promise.resolve(true) };
  new SnsEmbedTelegramHandler(
    telegram as any,
    sns,
    settings as any,
  ).onModuleInit();
  const cards: string[] = [];
  const reactions: string[] = [];
  const api = {
    sendChatAction: () => Promise.resolve(true),
    sendRichMessage: (_chat: number, msg: { html: string }) =>
      Promise.resolve(cards.push(msg.html)),
    setMessageReaction: (_chat: number, _msg: number, r: any[]) =>
      Promise.resolve(reactions.push(r[0].emoji)),
  };
  const message = {
    message_id: 1,
    date: 0,
    chat: { id: 1, type: 'private' },
    from: { id: 2, is_bot: false, first_name: 'A' },
    text,
  };
  const ctx = new Context(
    { update_id: 1, message } as any,
    api as any,
    {} as any,
  );
  await middleware(ctx, () => Promise.resolve());
  return { cards, reactions };
}

describe('card, silence or failure reaction', () => {
  it('text-only Threads post: a card without media', async () => {
    const pages = { 'fzthreads.com': textOnly };
    const d = await onDiscord(THREADS, pages);
    expect(d.cards).toHaveLength(1);
    expect(d.cards[0]).toMatchObject({
      description: 'Some updates on our AI efforts',
      images: [],
      videos: [],
    });
    expect(d.reactions).toEqual([]);
    const t = await onTelegram(THREADS, pages);
    expect(t.cards).toHaveLength(1);
    expect(t.cards[0]).toContain('Some updates on our AI efforts');
    expect(t.reactions).toEqual([]);
  });

  it('Threads post with only the avatar: no card, no reaction, preview kept', async () => {
    const pages = { 'fzthreads.com': withImage(AVATAR) };
    expect(await onDiscord(THREADS, pages)).toEqual({
      cards: [],
      reactions: [],
      suppressed: false,
    });
    expect(await onTelegram(THREADS, pages)).toEqual({
      cards: [],
      reactions: [],
    });
  });

  it('avatar only from one fixer: media from the other one is used', async () => {
    const { cards } = await onDiscord(THREADS, {
      'fzthreads.com': withImage(AVATAR),
      'fixthreads.seria.moe': withImage(PHOTO),
    });
    expect(cards.map((c) => c.images)).toEqual([[PHOTO]]);
  });

  it('a post that fails to load still gets the reaction', async () => {
    expect((await onDiscord(THREADS, {})).reactions).toEqual(['❌']);
    expect((await onTelegram(THREADS, {})).reactions).toEqual(['🤷']);
  });

  it('auto embed off: no card and no reaction on Discord', async () => {
    const pages = { 'fzthreads.com': textOnly };
    const off = { cards: [], reactions: [], suppressed: false };
    expect(await onDiscord(THREADS, pages, false)).toEqual(off);
    expect(await onDiscord(THREADS, {}, false)).toEqual(off);
  });

  it('X pages that are not posts are ignored', async () => {
    const text = 'https://x.com/home https://x.com/i/spaces/1abc';
    expect((await onDiscord(text, {})).reactions).toEqual([]);
    expect((await onTelegram(text, {})).reactions).toEqual([]);
  });
});

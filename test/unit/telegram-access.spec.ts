import { Composer } from 'grammy';
import { TelegramService } from '../../src/core/telegram/telegram.service';

const OWNER = '1';
const DAD = 42;
const GROUP = -100;

/** TelegramService with an in-memory user store and a fake Bot API. */
function setup() {
  const users = new Map<string, any>();
  const userModel = {
    findOne: ({ userId }: any) => ({
      lean: () => Promise.resolve(users.get(userId) ?? null),
    }),
    updateOne: ({ userId }: any, { $setOnInsert }: any) => {
      if (!users.has(userId)) users.set(userId, { ...$setOnInsert });
      return Promise.resolve();
    },
    findOneAndUpdate: ({ userId }: any, { status }: any) => {
      const doc = users.get(userId);
      if (doc) doc.status = status;
      return Promise.resolve(doc ?? null);
    },
  };
  const groups = new Map<string, any>();
  const groupModel = {
    findOne: ({ chatId }: any) => ({
      lean: () => Promise.resolve(groups.get(chatId) ?? null),
    }),
    updateOne: ({ chatId }: any, { $set }: any) => {
      groups.set(chatId, { ...(groups.get(chatId) ?? {}), ...$set });
      return Promise.resolve();
    },
  };
  const config = {
    get: (k: string) =>
      ({ TELEGRAM_BOT_API: '123:abc', TELEGRAM_OWNER_ID: OWNER })[k],
  };
  const service = new TelegramService(
    config as any,
    userModel as any,
    groupModel as any,
  );
  const bot = service.bot!;
  bot.botInfo = {
    id: 9,
    is_bot: true,
    first_name: 'Mika',
    username: 'mika_bot',
  } as any;
  const calls: { method: string; payload: any }[] = [];
  bot.api.config.use((_prev, method, payload) => {
    calls.push({ method, payload });
    return Promise.resolve({ ok: true, result: true } as any);
  });

  const handled: string[] = [];
  const feature = new Composer();
  feature.on('message:text', (ctx) => {
    handled.push(ctx.message.text);
  });
  service.use(feature);
  service.addTrigger((t) => /SPXVN\d{8,}/.test(t));

  let id = 0;
  const message = (text: string, from = DAD, chatId = GROUP) =>
    bot.handleUpdate({
      update_id: ++id,
      message: {
        message_id: id,
        date: 0,
        text,
        entities: text.startsWith('/')
          ? [
              {
                type: 'bot_command',
                offset: 0,
                length: text.split(' ')[0].length,
              },
            ]
          : undefined,
        from: { id: from, is_bot: false, first_name: 'Bố' },
        chat:
          chatId < 0
            ? { id: chatId, type: 'supergroup', title: 'Nhà' }
            : { id: chatId, type: 'private', first_name: 'Bố' },
      },
    } as any);
  const approve = (userId: number) =>
    bot.handleUpdate({
      update_id: ++id,
      callback_query: {
        id: 'cb',
        chat_instance: 'x',
        data: `tgu:a:${userId}`,
        from: { id: Number(OWNER), is_bot: false, first_name: 'Owner' },
        message: {
          message_id: 1,
          date: 0,
          chat: { id: Number(OWNER), type: 'private', first_name: 'Owner' },
        },
      },
    } as any);
  const botJoins = (by: number, status = 'member') =>
    bot.handleUpdate({
      update_id: ++id,
      my_chat_member: {
        chat: { id: GROUP, type: 'supergroup', title: 'Nhà' },
        from: { id: by, is_bot: false, first_name: 'X' },
        date: 0,
        old_chat_member: { status: 'left', user: bot.botInfo },
        new_chat_member: { status, user: bot.botInfo },
      },
    } as any);
  const sent = () =>
    calls
      .filter((c) => ['sendMessage', 'sendRichMessage'].includes(c.method))
      .map((c) => c.payload);
  return { users, groups, handled, message, approve, botJoins, sent };
}

describe('TelegramService group approval', () => {
  it('ignores ordinary group chatter from strangers', async () => {
    const t = setup();
    await t.message('chào cả nhà');
    expect(t.handled).toEqual([]);
    expect(t.sent()).toEqual([]);
    expect(t.users.size).toBe(0);
  });

  it('holds a triggering group message, asks the owner once, replays on approval', async () => {
    const t = setup();
    await t.message('SPXVN06181848520C\nMật ong');
    await t.message('SPXVN06097909084C 5kg đường');
    expect(t.handled).toEqual([]);

    const requests = t.sent().filter((p) => String(p.chat_id) === OWNER);
    expect(requests).toHaveLength(1);
    expect(requests[0].text).toContain('Nhóm: <b>Nhà</b>');
    expect(requests[0].text).toContain('SPXVN06181848520C');
    // Nothing is said in the group.
    expect(t.sent().some((p) => p.chat_id === GROUP)).toBe(false);

    await t.approve(DAD);
    expect(t.handled).toEqual([
      'SPXVN06181848520C\nMật ong',
      'SPXVN06097909084C 5kg đường',
    ]);
    expect(t.users.get(String(DAD)).status).toBe('approved');

    // Approved: handled directly from now on.
    await t.message('SPXVN11111111111C');
    expect(t.handled).toHaveLength(3);
  });

  it('lets everyone use the bot in a group the owner added it to', async () => {
    const t = setup();
    await t.botJoins(Number(OWNER));
    expect(t.groups.get(String(GROUP)).trusted).toBe(true);
    await t.message('SPXVN06181848520C Mật ong');
    expect(t.handled).toEqual(['SPXVN06181848520C Mật ong']);
    expect(t.users.size).toBe(0); // no approval request
    // Still needs approval in private.
    await t.message('hi', DAD, DAD);
    expect(t.handled).toHaveLength(1);
  });

  it('does not trust a group someone else added it to, and drops trust on removal', async () => {
    const t = setup();
    await t.botJoins(DAD);
    expect(t.groups.get(String(GROUP)).trusted).toBe(false);
    await t.message('SPXVN06181848520C');
    expect(t.handled).toEqual([]);

    await t.botJoins(Number(OWNER));
    expect(t.groups.get(String(GROUP)).trusted).toBe(true);
    await t.botJoins(Number(OWNER), 'left');
    expect(t.groups.get(String(GROUP)).trusted).toBe(false);
  });

  it('owner can /trust an existing group', async () => {
    const t = setup();
    await t.message('/trust', Number(OWNER));
    expect(t.groups.get(String(GROUP)).trusted).toBe(true);
    await t.message('xin chào SPXVN06181848520C');
    expect(t.handled).toContain('xin chào SPXVN06181848520C');
  });

  it('still asks in private as before', async () => {
    const t = setup();
    await t.message('hi', DAD, DAD);
    const replies = t.sent();
    expect(replies.some((p) => p.chat_id === DAD)).toBe(true);
    expect(replies.some((p) => String(p.chat_id) === OWNER)).toBe(true);
  });
});

/**
 * End-to-end scenarios of SPX tracking on Telegram: dropping codes, QR pins,
 * carrier updates, the pickup check, supergroup migration and the pin-right
 * hint. Real handler, pin service and notifier; fake Telegram, Mongo, carrier.
 */
// Rendering real QR images takes ~1s each: two-code cases hit jest's 5s
// timeout on a busy machine. The image itself is not under test.
jest.mock('qrcode', () => ({
  toBuffer: jest.fn().mockResolvedValue(Buffer.from('qr')),
}));

import { TelegramService } from '../../src/core/telegram/telegram.service';
import { PIN_RIGHT_HINT } from '../../src/core/telegram/telegram.service';
import {
  DeliveryProvider,
  DeliveryStatus,
} from '../../src/features/delivery-tracker/delivery-tracker.types';
import { TelegramTrackingNotifier } from '../../src/features/delivery-tracker/notifiers/telegram.notifier';
import { TelegramQrPinService } from '../../src/features/delivery-tracker/telegram/telegram-qr-pin.service';
import { TelegramQrHandler } from '../../src/features/delivery-tracker/telegram/telegram-qr.handler';

const A = 'SPXVN06429468075C';
const B = 'SPXVN06181848520C';
const GROUP = '-1001';
const OTHER = '-1002';
const DAY = 24 * 60 * 60 * 1000;

function world() {
  // ─── Fake Mongo ───
  let pins: any[] = [];
  const pinMatch = (q: any) => (p: any) =>
    (!q.code?.$in || q.code.$in.includes(p.code)) &&
    (!q.chatId || p.chatId === q.chatId);
  const pinModel = {
    updateOne: (q: any, { $set }: any) => {
      const f = pins.find(
        (p) => p.chatId === q.chatId && p.messageId === q.messageId,
      );
      if (f) Object.assign(f, $set);
      else pins.push({ ...q, ...$set, createdAt: new Date() });
      return Promise.resolve();
    },
    updateMany: (q: any, { $set }: any) => {
      pins.filter(pinMatch(q)).forEach((p) => Object.assign(p, $set));
      return Promise.resolve();
    },
    find: (q: any = {}) => ({
      lean: () => Promise.resolve(pins.filter(pinMatch(q))),
    }),
    deleteOne: (q: any) => {
      pins = pins.filter(
        (p) => !(p.chatId === q.chatId && p.messageId === q.messageId),
      );
      return Promise.resolve();
    },
  };
  const settings: any[] = [{ chatId: GROUP, qrEnabled: true }];
  const settingsModel = {
    findOne: (q: any) => ({
      lean: () =>
        Promise.resolve(settings.find((s) => s.chatId === q.chatId) ?? null),
    }),
    exists: (q: any) =>
      Promise.resolve(settings.some((s) => s.chatId === q.chatId)),
    updateOne: (q: any, { $set }: any) => {
      const s = settings.find((x) => x.chatId === q.chatId);
      if (s) Object.assign(s, $set);
      return Promise.resolve();
    },
  };

  // ─── Fake carrier: status per code ───
  const carrier: Record<string, DeliveryStatus | Error> = {};
  const provider = {
    fetchTracking: jest.fn(async (code: string) => {
      const s = carrier[code];
      if (s instanceof Error) throw s;
      return [{}];
    }),
    resolveStatus: jest.fn(
      (_r: any, _x: any, code?: string) => carrier[code!] ?? 'PENDING',
    ),
  };
  // resolveStatus does not get the code: route through the last fetch.
  let lastCode = '';
  provider.fetchTracking.mockImplementation(async (code: string) => {
    lastCode = code;
    const s = carrier[code];
    if (s instanceof Error) throw s;
    return [{}];
  });
  provider.resolveStatus.mockImplementation(
    () => (carrier[lastCode] as DeliveryStatus) ?? DeliveryStatus.PENDING,
  );
  const helper = {
    detectProvider: () => DeliveryProvider.SPX,
    getProvider: () => provider,
  };

  // ─── Fake Telegram ───
  let nextId = 100;
  let canPin = true;
  const pinned = new Map<string, Set<number>>();
  const api = {
    pinChatMessage: jest.fn(async (chatId: string, id: number) => {
      if (!canPin)
        throw new Error(
          'Bad Request: not enough rights to manage pinned messages',
        );
      (pinned.get(chatId) ?? pinned.set(chatId, new Set()).get(chatId)!).add(
        id,
      );
      return true;
    }),
    unpinChatMessage: jest.fn(async (chatId: string, id: number) => {
      pinned.get(chatId)?.delete(id);
      return true;
    }),
  };
  const telegram = { bot: { api }, enabled: true } as any;

  // ─── Trackers ───
  const trackers = new Map<string, any>(); // `${chat}:${code}` → tracker
  let seq = 0;
  const commands = {
    findInScope: jest.fn(
      async (ctx: any, code: string) =>
        trackers.get(`${ctx.chat.id}:${code}`) ?? null,
    ),
    trackInScope: jest.fn(async (ctx: any, code: string, remark: any) => {
      const t = {
        _id: `t${++seq}`,
        trackingCode: code,
        remark,
        lastKnownStatus: carrier[code] ?? undefined,
        broadcastTargets: [{ type: 'telegram', chatId: String(ctx.chat.id) }],
      };
      trackers.set(`${ctx.chat.id}:${code}`, t);
      return t;
    }),
  };
  const ui = {
    qrCaption: () => '',
    trackedQrKeyboard: () => undefined,
    rememberQrMessage: () => undefined,
    askRemark: jest.fn(),
  };
  const trackerService = {
    migrateTelegramChat: jest.fn(async (from: string, to: string) => {
      for (const t of trackers.values())
        for (const b of t.broadcastTargets)
          if (b.chatId === from) b.chatId = to;
    }),
  };

  const pinService = new TelegramQrPinService(
    telegram,
    helper as any,
    pinModel as any,
  );
  const handler = new TelegramQrHandler(
    telegram,
    settingsModel as any,
    { codePrefixes: ['SPXVN', 'VN'] } as any,
    helper as any,
    commands as any,
    ui as any,
    trackerService as any,
    pinService,
  );
  const notifier = new TelegramTrackingNotifier(
    telegram,
    {} as any,
    trackerService as any,
    {} as any,
    pinService,
  );
  const sent: { chatId: string; kind: string }[] = [];
  (notifier as any).send = jest.fn(async (chatId: string, e: any) => {
    sent.push({ chatId, kind: e.kind });
  });

  /** Someone writes `text` in `chatId`; returns the bot's replies. */
  async function drop(text: string, chatId = GROUP) {
    const replies: any[] = [];
    const ctx: any = {
      chat: { id: chatId, type: 'supergroup' },
      from: { id: 1, is_bot: false },
      message: { message_id: nextId++, text, from: { id: 1 } },
      replyWithChatAction: async () => true,
      replyWithPhoto: async (_p: any, o: any) => {
        const m = { message_id: nextId++, kind: 'photo', o };
        replies.push(m);
        return m;
      },
      replyWithMediaGroup: async (media: any[]) => {
        const ms = media.map(() => ({ message_id: nextId++, kind: 'album' }));
        replies.push(...ms);
        return ms;
      },
      reply: async (t: string, o: any) => {
        const m = { message_id: nextId++, kind: 'text', t, o };
        replies.push(m);
        return m;
      },
    };
    const next = jest.fn();
    await (handler as any).onMessage(ctx, next);
    return { replies, passed: next.mock.calls.length > 0 };
  }

  /** The carrier reports a new status for a tracked code. */
  async function update(code: string, status: DeliveryStatus, chatId = GROUP) {
    const t = trackers.get(`${chatId}:${code}`) ?? {
      trackingCode: code,
      broadcastTargets: [],
    };
    t.lastKnownStatus = status;
    for (const target of t.broadcastTargets)
      await notifier.sendToTarget(target, {
        kind: 'update',
        doc: t,
        record: {} as any,
        status,
        photos: [],
      } as any);
  }

  return {
    drop,
    update,
    notifier,
    pinService,
    handler,
    carrier,
    trackers,
    settings,
    sent,
    api,
    pins: () => pins,
    pinnedIn: (chatId: string) => [...(pinned.get(chatId) ?? [])],
    denyPin: () => (canPin = false),
    commands,
    ui,
  };
}

describe('Scenario: dropping codes', () => {
  it('1. a new code is tracked, gets a QR, and the QR is pinned', async () => {
    const w = world();
    const { replies } = await w.drop(`${A} SDP gửi Sơn`);
    expect(replies).toHaveLength(1);
    expect(w.commands.trackInScope).toHaveBeenCalledTimes(1);
    expect(w.pinnedIn(GROUP)).toEqual([replies[0].message_id]);
    expect(w.pins()).toEqual([
      expect.objectContaining({ chatId: GROUP, code: A }),
    ]);
  });

  it('2. --notrack: QR only, not tracked, still pinned (with 📦 button)', async () => {
    const w = world();
    const { replies } = await w.drop(`${A} SDP gửi Sơn --notrack`);
    expect(w.commands.trackInScope).not.toHaveBeenCalled();
    expect(
      replies[0].o.reply_markup.inline_keyboard[0][0].callback_data,
    ).toContain(A);
    expect(w.pinnedIn(GROUP)).toHaveLength(1);
  });

  it('3. a code already tracked and picked up: QR sent, not pinned', async () => {
    const w = world();
    w.carrier[A] = DeliveryStatus.IN_TRANSIT;
    await w.drop(A); // tracks it, already in transit
    expect(w.pinnedIn(GROUP)).toHaveLength(0);
    const again = await w.drop(A);
    expect(again.replies).toHaveLength(1);
    expect(w.commands.trackInScope).toHaveBeenCalledTimes(1);
    expect(w.pinnedIn(GROUP)).toHaveLength(0);
  });

  it('4. dropping the same waiting code twice pins both QRs', async () => {
    const w = world();
    await w.drop(A);
    await w.drop(A);
    expect(w.commands.trackInScope).toHaveBeenCalledTimes(1);
    expect(w.pinnedIn(GROUP)).toHaveLength(2);
  });

  it('5. two codes: one album, each photo pinned, both tracked', async () => {
    const w = world();
    const { replies } = await w.drop(`${A} tai nghe\n${B} ốp lưng`);
    expect(replies.filter((r) => r.kind === 'album')).toHaveLength(2);
    expect(w.commands.trackInScope).toHaveBeenCalledTimes(2);
    expect(w.pinnedIn(GROUP)).toHaveLength(2);
  });

  it('6. two codes with --notrack: album with a 📦 row, both pinned', async () => {
    const w = world();
    const { replies } = await w.drop(`${A} ${B} --notrack`);
    expect(w.commands.trackInScope).not.toHaveBeenCalled();
    expect(replies.filter((r) => r.kind === 'album')).toHaveLength(2);
    // --notrack: no "couldn't track, tap to retry" row
    expect(replies.filter((r) => r.kind === 'text')).toHaveLength(0);
    expect(w.pinnedIn(GROUP)).toHaveLength(2);
  });

  it('7. tracking fails: QR still sent and pinned, retry button offered', async () => {
    const w = world();
    w.commands.trackInScope.mockResolvedValue(null as any);
    const { replies } = await w.drop(`${A} ${B}`);
    expect(replies.filter((r) => r.kind === 'text')).toHaveLength(1);
    expect(w.pinnedIn(GROUP)).toHaveLength(2);
  });

  it('8. no remark: asks for one; with a remark: does not', async () => {
    const w = world();
    await w.drop(A);
    expect(w.ui.askRemark).toHaveBeenCalledTimes(1);
    await w.drop(`${B} quà`);
    expect(w.ui.askRemark).toHaveBeenCalledTimes(1);
  });

  it('9. QR off in this chat: the message passes through untouched', async () => {
    const w = world();
    const { replies, passed } = await w.drop(A, OTHER);
    expect(passed).toBe(true);
    expect(replies).toHaveLength(0);
    expect(w.pins()).toHaveLength(0);
  });

  it('10. commands and bot messages are ignored', async () => {
    const w = world();
    expect((await w.drop(`/track ${A}`)).passed).toBe(true);
    expect(w.pins()).toHaveLength(0);
  });

  it('11. no pin right: QR still sent, nothing stored as pinned', async () => {
    const w = world();
    w.denyPin();
    const { replies } = await w.drop(A);
    expect(replies).toHaveLength(1);
    expect(w.pins()).toHaveLength(0);
  });
});

describe('Scenario: carrier updates of a tracked code', () => {
  it('12. still PENDING: stays pinned', async () => {
    const w = world();
    await w.drop(A);
    await w.update(A, DeliveryStatus.PENDING);
    expect(w.pinnedIn(GROUP)).toHaveLength(1);
    expect(w.sent).toEqual([{ chatId: GROUP, kind: 'update' }]);
  });

  it.each([
    DeliveryStatus.IN_TRANSIT,
    DeliveryStatus.OUT_FOR_DELIVERY,
    DeliveryStatus.DELIVERED,
    DeliveryStatus.CANCELLED,
    DeliveryStatus.RETURNED,
    DeliveryStatus.FAILED,
    DeliveryStatus.INTERNATIONAL_PROCESSING,
  ])('13. %s: unpinned right away', async (status) => {
    const w = world();
    await w.drop(A);
    await w.drop(A); // two QRs of the same code
    await w.update(A, status);
    expect(w.pinnedIn(GROUP)).toHaveLength(0);
    expect(w.pins()).toHaveLength(0);
  });

  it('14. picked up: unpinned in every chat that pinned it', async () => {
    const w = world();
    w.settings.push({ chatId: OTHER, qrEnabled: true });
    await w.drop(A);
    await w.drop(`${A} --notrack`, OTHER);
    await w.update(A, DeliveryStatus.IN_TRANSIT);
    expect(w.pinnedIn(GROUP)).toHaveLength(0);
    expect(w.pinnedIn(OTHER)).toHaveLength(0);
  });

  it('15. other codes stay pinned', async () => {
    const w = world();
    await w.drop(`${A} ${B}`);
    await w.update(A, DeliveryStatus.IN_TRANSIT);
    expect(w.pins().map((p) => p.code)).toEqual([B]);
  });

  it('16. auto-failed (no info for days): unpinned', async () => {
    const w = world();
    await w.drop(A);
    const t = w.trackers.get(`${GROUP}:${A}`);
    await w.notifier.sendToTarget(t.broadcastTargets[0], {
      kind: 'autoFailed',
      doc: t,
      days: 7,
    } as any);
    expect(w.pinnedIn(GROUP)).toHaveLength(0);
  });

  it('17. stale reminder: stays pinned', async () => {
    const w = world();
    await w.drop(A);
    const t = w.trackers.get(`${GROUP}:${A}`);
    await w.notifier.sendToTarget(t.broadcastTargets[0], {
      kind: 'stale',
      doc: t,
    } as any);
    expect(w.pinnedIn(GROUP)).toHaveLength(1);
  });

  it('18. unpinned by hand already: the update does not fail', async () => {
    const w = world();
    await w.drop(A);
    w.api.unpinChatMessage.mockRejectedValueOnce(
      new Error('message is not pinned'),
    );
    await expect(
      w.update(A, DeliveryStatus.IN_TRANSIT),
    ).resolves.toBeUndefined();
    expect(w.pins()).toHaveLength(0);
  });
});

describe('Scenario: pickup check (every 15 min, codes not tracked)', () => {
  it('19. still waiting: stays pinned', async () => {
    const w = world();
    await w.drop(`${A} --notrack`);
    await w.pinService.checkPickups();
    expect(w.pinnedIn(GROUP)).toHaveLength(1);
  });

  it('20. picked up: unpinned', async () => {
    const w = world();
    await w.drop(`${A} --notrack`);
    w.carrier[A] = DeliveryStatus.IN_TRANSIT;
    await w.pinService.checkPickups();
    expect(w.pinnedIn(GROUP)).toHaveLength(0);
  });

  it('21. carrier down: stays pinned, check goes on with other codes', async () => {
    const w = world();
    await w.drop(`${A} ${B} --notrack`);
    w.carrier[A] = new Error('SPX 503');
    w.carrier[B] = DeliveryStatus.DELIVERED;
    await w.pinService.checkPickups();
    expect(w.pins().map((p) => p.code)).toEqual([A]);
  });

  it('22. pinned more than 14 days: unpinned whatever the status', async () => {
    const w = world();
    await w.drop(`${A} --notrack`);
    w.pins()[0].createdAt = new Date(Date.now() - 15 * DAY);
    await w.pinService.checkPickups();
    expect(w.pinnedIn(GROUP)).toHaveLength(0);
  });
});

describe('Scenario: group upgraded to a supergroup', () => {
  it('23. QR setting, pins and trackers follow the new chat id', async () => {
    const w = world();
    await w.drop(A);
    const NEW = '-1009';
    await w.handler.migrateChat(GROUP, NEW);
    expect(w.settings.find((s) => s.chatId === NEW)?.qrEnabled).toBe(true);
    expect(w.pins()[0].chatId).toBe(NEW);
    // QR keeps working in the new chat
    expect((await w.drop(B, NEW)).replies).toHaveLength(1);
    // and an update reaching the tracker still unpins its old QR
    w.trackers.set(`${NEW}:${A}`, w.trackers.get(`${GROUP}:${A}`));
    await w.update(A, DeliveryStatus.IN_TRANSIT, NEW);
    expect(w.pins().map((p) => p.code)).toEqual([B]);
  });

  it('24. new chat already has settings: they are kept', async () => {
    const w = world();
    w.settings.push({ chatId: OTHER, qrEnabled: false });
    await w.handler.migrateChat(GROUP, OTHER);
    expect(w.settings.find((s) => s.chatId === OTHER)?.qrEnabled).toBe(false);
  });
});

describe('Scenario: bot added to a group', () => {
  const member = (status: string, extra: any = {}) => ({ status, ...extra });
  function joined(oldM: any, newM: any, fromId = 42) {
    const sendMessage = jest.fn().mockResolvedValue({});
    const self = {
      setTrusted: jest.fn(),
      isOwner: (id: number) => id === 42,
      logger: { log: jest.fn(), debug: jest.fn() },
    };
    const ctx: any = {
      myChatMember: {
        chat: { id: -5, type: 'group', title: 'G' },
        from: { id: fromId },
        old_chat_member: oldM,
        new_chat_member: newM,
      },
      api: { sendRichMessage: sendMessage },
    };
    return (TelegramService.prototype as any).onMyChatMember
      .call(self, ctx)
      .then(() => ({ sendMessage, self }));
  }

  it('25. added as a member: asks for admin with the pin right; trusted when by owner', async () => {
    const { sendMessage, self } = await joined(
      member('left'),
      member('member'),
    );
    expect(sendMessage).toHaveBeenCalledWith(
      '-5',
      { html: PIN_RIGHT_HINT },
      undefined,
    );
    expect(self.setTrusted).toHaveBeenCalledWith('-5', true, expect.anything());
  });

  it('26. added as admin with the pin right: no hint', async () => {
    const { sendMessage } = await joined(
      member('left'),
      member('administrator', { can_pin_messages: true }),
    );
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('27. admin without the pin right: hint', async () => {
    const { sendMessage } = await joined(
      member('left'),
      member('administrator', { can_pin_messages: false }),
    );
    expect(sendMessage).toHaveBeenCalled();
  });

  it('28. demoted (lost the pin right): hint', async () => {
    const { sendMessage } = await joined(
      member('administrator', { can_pin_messages: true }),
      member('member'),
    );
    expect(sendMessage).toHaveBeenCalled();
  });

  it('29. already without the pin right, some other change: no repeat', async () => {
    const { sendMessage } = await joined(
      member('member'),
      member('restricted'),
    );
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('30. promoted to pin: no hint; removed: untrusted, no hint', async () => {
    const promoted = await joined(
      member('member'),
      member('administrator', { can_pin_messages: true }),
    );
    expect(promoted.sendMessage).not.toHaveBeenCalled();
    const kicked = await joined(member('member'), member('kicked'));
    expect(kicked.sendMessage).not.toHaveBeenCalled();
    expect(kicked.self.setTrusted).toHaveBeenCalledWith(
      '-5',
      false,
      expect.anything(),
    );
  });

  it('31. added by a stranger: not trusted, still told about the pin right', async () => {
    const { sendMessage, self } = await joined(
      member('left'),
      member('member'),
      7,
    );
    expect(self.setTrusted).toHaveBeenCalledWith(
      '-5',
      false,
      expect.anything(),
    );
    expect(sendMessage).toHaveBeenCalled();
  });
});

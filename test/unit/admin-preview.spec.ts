import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Client } from 'discord.js';
import { TelegramService } from '../../src/core/telegram';
import { AdminPreviewController } from '../../src/features/admin-preview/admin-preview.controller';
import { AdminPreviewModule } from '../../src/features/admin-preview/admin-preview.module';
import { TelegramQrHandler } from '../../src/features/delivery-tracker/telegram/telegram-qr.handler';
import { InlineKeyboard } from 'grammy';
import {
  AdminAuthService,
  parseCookies,
  safeEqual,
} from '../../src/features/admin-preview/admin-auth.service';
import { readAdminPreviewConfig } from '../../src/features/admin-preview/admin-preview.config';
import { AdminPreviewRegistry } from '../../src/features/admin-preview/admin-preview.registry';
import { AdminPreviewService } from '../../src/features/admin-preview/admin-preview.service';
import type { PreviewScenario } from '../../src/features/admin-preview/admin-preview.types';
import { RateLimiter } from '../../src/features/admin-preview/rate-limiter';
import { samplePhoto } from '../../src/features/admin-preview/sample-image';
import {
  DeliveryPreviewScenarios,
  parseRecord,
  PREVIEW_TRACKER_ID,
  telegramLayout,
} from '../../src/features/delivery-tracker/admin-preview/delivery-preview.scenarios';
import { DeliveryTrackerEmbeds } from '../../src/features/delivery-tracker/delivery-tracker.embeds';
import { DeliveryStatus } from '../../src/features/delivery-tracker/delivery-tracker.types';
import { DiscordTrackingNotifier } from '../../src/features/delivery-tracker/notifiers/discord.notifier';
import {
  neutralizeKeyboard,
  PREVIEW_NOOP_CALLBACK,
  TelegramTrackingNotifier,
} from '../../src/features/delivery-tracker/notifiers/telegram.notifier';
import { TelegramNotifySettingsService } from '../../src/features/delivery-tracker/telegram/telegram-notify-settings.service';
import { TelegramTrackFormatter } from '../../src/features/delivery-tracker/telegram/telegram-track.formatter';
import { TelegramTrackerUiService } from '../../src/features/delivery-tracker/telegram/telegram-tracker-ui.service';
import { EmbedService } from '../../src/shared/embed';

const TOKEN = 'x'.repeat(32);
const ENV = {
  ADMIN_DASHBOARD_ENABLED: 'true',
  ADMIN_DASHBOARD_TOKEN: TOKEN,
  ADMIN_DASHBOARD_URL: 'https://bot.example/',
  OWNER_ID: '111',
  TELEGRAM_OWNER_ID: '222',
  CLIENT_ID: 'cid',
  DISCORD_CLIENT_SECRET: 'secret',
  JWT_SECRET: 'jwt',
};

const config = (over: Record<string, string | undefined> = {}) => {
  const r = readAdminPreviewConfig({ ...ENV, ...over });
  if ('disabled' in r) throw new Error(r.disabled);
  return r.config;
};

describe('readAdminPreviewConfig', () => {
  it('is off unless explicitly enabled', () => {
    expect(
      readAdminPreviewConfig({ ...ENV, ADMIN_DASHBOARD_ENABLED: undefined }),
    ).toHaveProperty('disabled');
    expect(
      readAdminPreviewConfig({ ...ENV, ADMIN_DASHBOARD_ENABLED: '1' }),
    ).toHaveProperty('disabled');
  });

  it('refuses short tokens and missing owner / url / OAuth app', () => {
    for (const over of [
      { ADMIN_DASHBOARD_TOKEN: 'short' },
      { OWNER_ID: '' },
      { ADMIN_DASHBOARD_URL: 'bot.example' },
      { DISCORD_CLIENT_SECRET: undefined },
    ]) {
      expect(readAdminPreviewConfig({ ...ENV, ...over })).toHaveProperty(
        'disabled',
      );
    }
  });

  it('defaults to prod and trims the url', () => {
    const c = config();
    expect(c.isProd).toBe(true);
    expect(c.baseUrl).toBe('https://bot.example');
    expect(config({ ADMIN_DASHBOARD_ENV: 'test' }).isProd).toBe(false);
  });
});

describe('AdminAuthService', () => {
  const auth = new AdminAuthService(config(), {} as any);

  it('signs and verifies cookies of the right kind only', () => {
    const { cookie } = auth.newSession('111', 1000);
    expect(auth.verify(cookie, 'session', 2000)?.v).toBe('111');
    expect(auth.verify(cookie, 'pending', 2000)).toBeNull();
    expect(auth.verify(cookie, 'session', 1000 + 31 * 60 * 1000)).toBeNull();
  });

  it('rejects tampered cookies and sessions of other users', () => {
    const { cookie } = auth.newSession('111');
    const [body, mac] = cookie.split('.');
    const forged = Buffer.from(
      JSON.stringify({
        ...JSON.parse(Buffer.from(body, 'base64url').toString()),
        v: '999',
      }),
    ).toString('base64url');
    expect(auth.verify(`${forged}.${mac}`, 'session')).toBeNull();
    expect(auth.verify(auth.newSession('999').cookie, 'session')).toBeNull();
    expect(auth.verify('garbage', 'session')).toBeNull();
    // Another token signs different cookies
    const other = new AdminAuthService(
      config({ ADMIN_DASHBOARD_TOKEN: 'y'.repeat(32) }),
      {} as any,
    );
    expect(other.verify(cookie, 'session')).toBeNull();
  });

  it('checks the token and the owner', () => {
    expect(auth.checkToken(TOKEN)).toBe(true);
    expect(auth.checkToken(TOKEN + 'x')).toBe(false);
    expect(auth.checkToken(undefined)).toBe(false);
    expect(auth.isOwner('111')).toBe(true);
    expect(auth.isOwner('1111')).toBe(false);
  });

  it('builds the OAuth url with state and identify scope only', () => {
    const url = new URL(auth.oauthUrl('st'));
    expect(url.searchParams.get('scope')).toBe('identify');
    expect(url.searchParams.get('state')).toBe('st');
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://bot.example/api/admin/auth/callback',
    );
  });

  it('parses cookies and compares in constant time', () => {
    expect(parseCookies('a=1; b=x%3Dy; bad')).toEqual({ a: '1', b: 'x=y' });
    expect(safeEqual('a', 'a')).toBe(true);
    expect(safeEqual('a', 'ab')).toBe(false);
  });
});

describe('RateLimiter', () => {
  it('blocks past the limit until the window passes', () => {
    const rl = new RateLimiter(2, 1000);
    expect(rl.take('k', 0)).toBe(true);
    expect(rl.take('k', 10)).toBe(true);
    expect(rl.take('k', 20)).toBe(false);
    expect(rl.retryAfter('k', 20)).toBe(980);
    expect(rl.take('k', 1001)).toBe(true);
  });
});

describe('AdminPreviewService', () => {
  const scenario = (): PreviewScenario & { sendMock: jest.Mock } => {
    const sendMock = jest.fn().mockResolvedValue(undefined);
    return {
      id: 's',
      module: 'm',
      label: 'S',
      platforms: ['discord', 'telegram'],
      fields: [],
      seed: () => Promise.resolve({}),
      render: () => Promise.resolve({}),
      send: sendMock,
      sendMock,
    } as any;
  };

  const setup = (over: Record<string, string> = {}) => {
    const registry = new AdminPreviewRegistry();
    const s = scenario();
    registry.register(s);
    return { s, service: new AdminPreviewService(config(over), registry) };
  };

  it('sends only to the owner, whatever the request says', async () => {
    const { s, service } = setup({ ADMIN_DASHBOARD_ENV: 'test' });
    await service.send(
      {
        scenario: 's',
        input: { chatId: 'evil' },
        platforms: ['discord', 'telegram', 'x' as any],
      },
      '111',
    );
    expect(s.sendMock).toHaveBeenCalledWith(
      { chatId: 'evil' },
      ['discord', 'telegram'],
      {
        discordUserId: '111',
        telegramChatId: '222',
      },
    );
  });

  it('needs the typed confirm on prod', async () => {
    const { s, service } = setup();
    await expect(
      service.send({ scenario: 's', input: {}, platforms: ['discord'] }, '111'),
    ).rejects.toThrow(/PROD/);
    await service.send(
      { scenario: 's', input: {}, platforms: ['discord'], confirm: 'PROD' },
      '111',
    );
    expect(s.sendMock).toHaveBeenCalledTimes(1);
  });

  it('rate limits sends', async () => {
    const { service } = setup({ ADMIN_DASHBOARD_ENV: 'test' });
    const send = () =>
      service.send({ scenario: 's', input: {}, platforms: ['discord'] }, '111');
    for (let i = 0; i < 10; i++) await send();
    await expect(send()).rejects.toThrow(/Too many/);
  });

  it('rejects unknown scenarios and duplicate registrations', async () => {
    const { service } = setup();
    await expect(service.render('nope', {})).rejects.toThrow(/Unknown/);
    const r = new AdminPreviewRegistry();
    r.register(scenario());
    expect(() => r.register(scenario())).toThrow(/Duplicate/);
  });
});

describe('delivery preview scenarios', () => {
  const formatter = new TelegramTrackFormatter();
  const embeds = new DeliveryTrackerEmbeds(
    { user: null } as any,
    new EmbedService(),
  );
  const api = {
    sendMessage: jest.fn().mockResolvedValue({}),
    sendRichMessage: jest.fn().mockResolvedValue({}),
    sendPhoto: jest.fn().mockResolvedValue({}),
    sendMediaGroup: jest.fn().mockResolvedValue([]),
  };
  const telegram = { bot: { api }, enabled: true } as any;
  const quiet = Object.assign(
    Object.create(TelegramNotifySettingsService.prototype),
    {
      isSilent: jest.fn().mockResolvedValue(false),
    },
  );
  const trackerService = {
    removeTelegramChatTargets: jest.fn(),
    migrateTelegramChat: jest.fn(),
  };
  const tgNotifier = new TelegramTrackingNotifier(
    telegram,
    formatter,
    trackerService as any,
    quiet,
  );
  const dmSend = jest.fn().mockResolvedValue({});
  const client = {
    users: { fetch: jest.fn().mockResolvedValue({ send: dmSend }) },
  } as any;
  const dcNotifier = new DiscordTrackingNotifier(client, embeds, quiet);
  const ui = new TelegramTrackerUiService(telegram, null as any, formatter);
  const qr = {
    findCodes: (t: string) =>
      t.includes('SPXVN')
        ? [{ code: 'SPXVN000000000001', remark: 'Tai nghe' }]
        : [],
  };
  const registry = new AdminPreviewRegistry();
  const scenarios = new DeliveryPreviewScenarios(
    registry,
    tgNotifier,
    dcNotifier,
    formatter,
    embeds,
    quiet,
    qr as any,
    ui,
    telegram,
    client,
  );
  scenarios.onModuleInit();
  const to = { discordUserId: '111', telegramChatId: '222' };

  beforeEach(() => jest.clearAllMocks());

  it('registers every TrackingEvent kind plus /info, /list, /silent and QR', () => {
    expect(registry.list().map((s) => s.id)).toEqual([
      'delivery.update',
      'delivery.milestone',
      'delivery.reason',
      'delivery.photo',
      'delivery.album',
      'delivery.displaySwap',
      'delivery.stale',
      'delivery.awaitingPickup',
      'delivery.autoFailed',
      'delivery.info',
      'delivery.list',
      'delivery.silent',
      'delivery.qr',
    ]);
  });

  it('seeds every scenario and renders it without errors', async () => {
    for (const s of registry.list()) {
      const input = await s.seed();
      const out = await s.render(input);
      expect(out.telegram).toBeDefined();
    }
  });

  it.each(['SPX', 'J&T'])(
    'maps the %s sample through the real provider',
    async (carrier) => {
      const s = registry.get('delivery.update')!;
      const input = await s.seed({ carrier });
      const record = JSON.parse(String(input.record));
      expect(record.description).toBeTruthy();
      expect(record.rawData).toBeUndefined();
      const { doc } = await scenarios.buildTracker(input);
      expect(String((doc as any)._id)).toBe(PREVIEW_TRACKER_ID);
      expect(doc.records.length).toBeGreaterThan(1);
    },
  );

  it('applies form edits: record JSON, status and reason', async () => {
    const s = registry.get('delivery.reason')!;
    const input = await s.seed();
    expect(JSON.parse(String(input.record)).reason).toBe(
      'Khách hẹn giao lại vào ngày mai',
    );
    const edited = {
      ...input,
      record: JSON.stringify({ description: 'Mô tả <sửa>' }),
    };
    const { record, status } = await scenarios.buildTracker(edited);
    expect(record.description).toBe('Mô tả <sửa>');
    expect(status).toBe(DeliveryStatus.FAILED);
    const r = (await s.render(edited)) as any;
    expect(r.telegram.text).toContain('Mô tả &lt;sửa&gt;');
  });

  it('sends a photo update through the real notifiers to the owner only', async () => {
    const s = registry.get('delivery.photo')!;
    await s.send(await s.seed(), ['telegram', 'discord'], to);
    // Photos sit inside one rich message.
    expect(api.sendRichMessage).toHaveBeenCalledTimes(1);
    expect(api.sendRichMessage.mock.calls[0][0]).toBe('222');
    expect(api.sendRichMessage.mock.calls[0][1].media).toHaveLength(1);
    expect(client.users.fetch).toHaveBeenCalledWith('111');
    expect(dmSend.mock.calls[0][0].files).toHaveLength(1);
    expect(trackerService.removeTelegramChatTargets).not.toHaveBeenCalled();
  });

  it('sends several photos inside one rich message', async () => {
    const s = registry.get('delivery.album')!;
    await s.send(await s.seed(), ['telegram'], to);
    expect(api.sendRichMessage).toHaveBeenCalledTimes(1);
    expect(api.sendRichMessage.mock.calls[0][1].media).toHaveLength(3);
    expect(api.sendMediaGroup).not.toHaveBeenCalled();
  });

  it('neutralizes callback buttons on sent previews', async () => {
    const s = registry.get('delivery.stale')!;
    await s.send(await s.seed(), ['telegram'], to);
    const kb = api.sendRichMessage.mock.calls[0][2]
      .reply_markup as InlineKeyboard;
    const buttons = kb.inline_keyboard.flat();
    expect(buttons.some((b: any) => b.url)).toBe(true);
    for (const b of buttons as any[]) {
      if ('callback_data' in b)
        expect(b.callback_data).toBe(PREVIEW_NOOP_CALLBACK);
    }
  });

  it('renders the list page and the silent panels', async () => {
    const list = (await registry
      .get('delivery.list')!
      .render({ count: 12, page: 1 })) as any;
    expect(list.telegram.text).toContain('Trang 2/2');
    const silent = (await registry
      .get('delivery.silent')!
      .render({ quietTransit: true })) as any;
    expect(silent.telegram.text).toContain('im lặng');
    expect(silent.discord.content).toContain('In transit: **silent**');
  });

  it('QR: errors without a code, sends a photo with one', async () => {
    const s = registry.get('delivery.qr')!;
    await expect(s.render({ message: 'không có mã' })).rejects.toThrow(/SPX/);
    await s.send(await s.seed(), ['telegram'], to);
    expect(api.sendPhoto.mock.calls[0][0]).toBe('222');
  });
});

describe('preview helpers', () => {
  it('parseRecord merges edits and rejects bad JSON', () => {
    const base = {
      status: 'A',
      description: 'B',
      timestamp: 5,
      location: null,
    };
    expect(parseRecord('', base)).toEqual(base);
    expect(parseRecord('{"location":"Hub"}', base).location).toBe('Hub');
    expect(() => parseRecord('{', base)).toThrow(/JSON/);
    expect(() => parseRecord('[1]', base)).toThrow(/object/);
  });

  it('telegramLayout mirrors the caption limit', () => {
    expect(telegramLayout(0, 10)).toBe('sendRichMessage');
    expect(telegramLayout(3, 10)).toBe('sendRichMessage, 3 ảnh trong tin');
  });

  it('neutralizeKeyboard keeps links', () => {
    const kb = neutralizeKeyboard(
      new InlineKeyboard().url('L', 'https://x').text('T', 'real'),
    );
    expect(kb.inline_keyboard[0]).toEqual([
      { text: 'L', url: 'https://x' },
      { text: 'T', callback_data: PREVIEW_NOOP_CALLBACK },
    ]);
  });

  it('samplePhoto is a PNG', () => {
    const png = samplePhoto(0, 8, 8);
    expect(png.subarray(1, 4).toString()).toBe('PNG');
  });
});

describe('AdminPreviewModule wiring', () => {
  const stubs = [
    TelegramTrackingNotifier,
    DiscordTrackingNotifier,
    TelegramTrackFormatter,
    DeliveryTrackerEmbeds,
    TelegramNotifySettingsService,
    TelegramQrHandler,
    TelegramTrackerUiService,
    TelegramService,
    Client,
  ].map((provide) => ({ provide, useValue: {} }));

  it('registers nothing when disabled', async () => {
    const m = await Test.createTestingModule({
      imports: [AdminPreviewModule.register({})],
      providers: [DeliveryPreviewScenarios, ...stubs],
    }).compile();
    expect(() => m.get(AdminPreviewRegistry)).toThrow();
    await m.init();
  });

  it('injects the registry into module scenarios when enabled', async () => {
    // TelegramModule is global in the app.
    @Global()
    @Module({
      providers: [{ provide: TelegramService, useValue: { enabled: false } }],
      exports: [TelegramService],
    })
    class FakeTelegramModule {}
    const m = await Test.createTestingModule({
      imports: [FakeTelegramModule, AdminPreviewModule.register(ENV)],
      providers: [DeliveryPreviewScenarios, ...stubs],
    }).compile();
    m.get(DeliveryPreviewScenarios).onModuleInit();
    expect(m.get(AdminPreviewRegistry).list()).toHaveLength(13);
    expect(m.get(AdminPreviewController)).toBeDefined();
  });
});

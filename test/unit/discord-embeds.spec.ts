import { MessageFlags } from 'discord.js';
import { DeliveryTrackerConstants as C } from '../../src/features/delivery-tracker/delivery-tracker.constants';
import { DeliveryTrackerEmbeds } from '../../src/features/delivery-tracker/delivery-tracker.embeds';
import {
  DeliveryProvider,
  DeliveryStatus,
} from '../../src/features/delivery-tracker/delivery-tracker.types';
import { DiscordTrackingNotifier } from '../../src/features/delivery-tracker/notifiers/discord.notifier';
import { EmbedService } from '../../src/shared/embed';
import { makeRecord, makeTracker } from './helpers';

const fakeClient = (user?: any) => ({ user }) as any;

describe('DeliveryTrackerEmbeds', () => {
  const embeds = new DeliveryTrackerEmbeds(
    fakeClient({
      displayName: 'MikaTest',
      displayAvatarURL: () => 'https://cdn/avatar.png',
    }),
    new EmbedService(),
  );

  it('footer uses the bot user, or the default name without one', () => {
    const e = embeds.trackEditEmbed('x').toJSON();
    expect(e.footer).toEqual({
      text: 'MikaTest',
      icon_url: 'https://cdn/avatar.png',
    });
    expect(e.timestamp).toBeDefined();
    const anon = new DeliveryTrackerEmbeds(fakeClient(), new EmbedService())
      .trackEditEmbed('x')
      .toJSON();
    expect(anon.footer?.text).toBe(C.DEFAULT_BOT_NAME);
  });

  describe('trackingUpdateEmbed', () => {
    it('renders all lines when every field is present', () => {
      const e = embeds
        .trackingUpdateEmbed(
          makeTracker({
            provider: DeliveryProvider.LEX,
            providerMeta: { displayCode: 'LEXVN1' },
          }),
          makeRecord({
            code: 'F980',
            reason: 'Hẹn lại',
            location: 'Kho A',
            rawData: { shippingProvider: 'Ninja Van' },
          }),
          DeliveryStatus.DELIVERED,
        )
        .toJSON();
      expect(e.color).toBe(C.STATUS_COLORS[DeliveryStatus.DELIVERED]);
      expect(e.author?.name).toBe('🔔 LEX Update');
      expect(e.description).toBe(
        [
          '📦 [`[LEX]LEXVN1`](<https://spx.vn/track?tracking_number=SPXVN123>) - **Áo khoác**',
          '',
          '🧩 **Code**: F980',
          '📌 **Status**: In transit',
          '📝 **Description**: Đơn hàng đang được vận chuyển',
          '⚠️ **Reason**: Hẹn lại',
          '🕒 **Date**: 09/01/2026 12:07:24',
          '📍 **Location**: Kho A',
          '🚚 **Carrier**: Ninja Van',
        ].join('\n'),
      );
    });

    it('omits code/reason/carrier when absent and shows N/A location', () => {
      const d = embeds
        .trackingUpdateEmbed(
          makeTracker(),
          makeRecord({ rawData: { shippingProvider: 'X' } }),
        )
        .toJSON().description!;
      expect(d).not.toContain('🧩');
      expect(d).not.toContain('⚠️');
      expect(d).not.toContain('🚚');
      expect(d).toContain('📍 **Location**: N/A');
    });

    it('falls back to the tracker status color', () => {
      const e = embeds
        .trackingUpdateEmbed(
          makeTracker({ lastKnownStatus: DeliveryStatus.PENDING }),
          makeRecord(),
        )
        .toJSON();
      expect(e.color).toBe(C.STATUS_COLORS[DeliveryStatus.PENDING]);
    });
  });

  describe('trackerListEmbed', () => {
    it('empty list', () => {
      const e = embeds.trackerListEmbed([], 'u1').toJSON();
      expect(e.color).toBe(C.COLOR_MUTED);
      expect(e.description).toBe('📭 You have no active trackers.');
      expect(e.title).toBeUndefined();
    });

    it('lists trackers with owner and broadcast marks, no page footer on one page', () => {
      const e = embeds
        .trackerListEmbed(
          [
            makeTracker({
              broadcastTargets: [
                { userId: 'u2', status: 'approved', type: 'dm' },
                { userId: 'u3', status: 'pending', type: 'dm' },
              ],
            }),
            makeTracker({ ownerId: 'other', trackingCode: 'C2', remark: 'R2' }),
          ],
          'u1',
        )
        .toJSON();
      expect(e.title).toBe('📋 Your Active Trackers');
      expect(e.color).toBe(C.DEFAULT_COLOR);
      const [l1, l2] = e.description!.split('\n');
      expect(l1).toMatch(
        /\[`\[SPX\]SPXVN123`\]\(<.*>\) — \*\*Áo khoác\*\* 📢1 👑$/,
      );
      expect(l2).toMatch(/— \*\*R2\*\*$/);
      expect(e.footer?.text).toBe('MikaTest');
    });

    it('paginates with a page footer', () => {
      const list = Array.from({ length: C.TRACK_LIST_PAGE_SIZE + 1 }, (_, i) =>
        makeTracker({ remark: `R${i}` }),
      );
      const e = embeds.trackerListEmbed(list, 'u1', 1).toJSON();
      expect(e.description!.split('\n')).toHaveLength(1);
      expect(e.footer?.text).toBe(`Page 2/2 • ${list.length} tracker(s)`);
    });
  });

  describe('trackerInfoEmbed', () => {
    const records = Array.from({ length: 5 }, (_, i) =>
      makeRecord({ status: `S${i}`, location: i === 0 ? 'Kho A' : null }),
    );

    it('full view includes broadcast/ended lines and history', () => {
      const d = embeds
        .trackerInfoEmbed(makeTracker({ records, isEnded: true }))
        .toJSON().description!;
      expect(d).toContain('Status: **IN_TRANSIT**');
      expect(d).toContain('Broadcast to: **0** approved target(s)');
      expect(d).toContain('Ended: ✅ | Failed: ❌');
      expect(d).toContain(
        '`09/01/2026 12:07:24` — **S0**\n> Đơn hàng đang được vận chuyển @ Kho A',
      );
      expect(d).toContain('— **S1**\n> Đơn hàng đang được vận chuyển\n');
    });

    it('broadcast view hides admin lines and caps records', () => {
      const d = embeds
        .trackerInfoEmbed(makeTracker({ records }), true)
        .toJSON().description!;
      expect(d).not.toContain('Broadcast to');
      expect(d).not.toContain('Ended:');
      expect(d).toContain(
        `... and ${5 - C.INITIAL_RECORDS_LIMIT} more records`,
      );
    });
  });

  it('staleWarningEmbed', () => {
    const e = embeds
      .staleWarningEmbed(
        makeTracker({ lastUpdatedAt: new Date(Date.now() - 12 * 86400_000) }),
      )
      .toJSON();
    expect(e.title).toBe('⚠️ Tracker Stale Warning');
    expect(e.color).toBe(C.COLOR_WARNING);
    expect(e.description).toContain(
      "**SPXVN123** (Áo khoác) hasn't received updates in **12 days**",
    );
    expect(e.description).toContain(`**${C.AUTO_FAIL_DAYS} days**`);
  });

  it('watchalongInviteEmbed', () => {
    const e = embeds.watchalongInviteEmbed(makeTracker(), 'alice').toJSON();
    expect(e.title).toBe('📦 Delivery Tracking Invite');
    expect(e.description).toContain('**alice** wants to share');
    expect(e.description).toContain('📦 Code: `[SPX]SPXVN123`');
  });

  it('trackerCreatedWithHistoryEmbed with and without records', () => {
    const none = embeds
      .trackerCreatedWithHistoryEmbed(
        makeTracker({ lastKnownStatus: 'UNKNOWN' }),
        'SPX',
        [],
      )
      .toJSON();
    expect(none.title).toBe('📦 Tracker Created');
    expect(none.color).toBe(C.COLOR_SUCCESS);
    expect(none.description).toContain('⏳ No tracking updates yet');
    const withRecs = embeds
      .trackerCreatedWithHistoryEmbed(makeTracker(), 'SPX', [
        makeRecord({ location: 'Kho A' }),
        makeRecord(),
      ])
      .toJSON().description!;
    expect(withRecs).toContain('**📋 Last updates:**');
    expect(withRecs).toContain('> 🕒 09/01/2026 12:07:24 📍 Kho A');
    expect(withRecs.split('\n').pop()).toBe('> 🕒 09/01/2026 12:07:24');
  });

  it('trackerCreatedEmbed caps initial records', () => {
    const [e] = embeds.trackerCreatedEmbed([
      {
        tracker: makeTracker(),
        initialRecords: Array.from({ length: 10 }, () => makeRecord()),
      },
    ]);
    expect(e.toJSON().description!.match(/📌/g)).toHaveLength(
      C.INITIAL_RECORDS_LIMIT,
    );
  });
});

describe('DiscordTrackingNotifier', () => {
  const send = jest.fn();
  const client = {
    users: { fetch: jest.fn().mockResolvedValue({ send }) },
    channels: { fetch: jest.fn().mockResolvedValue({ send }) },
  } as any;
  const embeds = new DeliveryTrackerEmbeds(fakeClient(), new EmbedService());
  const quiet = { isSilent: jest.fn().mockResolvedValue(false) };
  const notifier = new DiscordTrackingNotifier(client, embeds, quiet as any);
  const doc = makeTracker();

  beforeEach(() => jest.clearAllMocks());

  it('sends silently (SuppressNotifications) when /delivery silent says so', async () => {
    quiet.isSilent.mockResolvedValueOnce(true);
    await notifier.sendToTarget(
      { type: 'channel', channelId: 'c9', userId: 'u1', status: 'approved' },
      { kind: 'stale', doc },
    );
    expect(quiet.isSilent).toHaveBeenCalledWith('dc:ch:c9', expect.anything());
    expect(
      send.mock.calls[0][0].flags & MessageFlags.SuppressNotifications,
    ).toBeTruthy();

    await notifier.sendToOwner('u2', {
      kind: 'autoFailed',
      doc,
      days: 60,
    });
    expect(quiet.isSilent).toHaveBeenLastCalledWith(
      'dc:dm:u2',
      expect.anything(),
    );
    expect(send.mock.calls[1][0].flags).toBeUndefined();
  });

  it('routes targets and owners', () => {
    expect(
      notifier.supportsTarget({ type: 'dm', userId: 'a', status: 'approved' }),
    ).toBe(true);
    expect(
      notifier.supportsTarget({
        type: 'telegram',
        userId: 'a',
        status: 'approved',
      }),
    ).toBe(false);
    expect(notifier.supportsOwner('123456789')).toBe(true);
  });

  it('update: attaches photos and sets the first as embed image', async () => {
    const spy = jest.spyOn(embeds, 'trackingUpdateEmbed');
    await notifier.sendToOwner('u1', {
      kind: 'update',
      doc,
      record: makeRecord(),
      status: DeliveryStatus.DELIVERED,
      photos: [{ buffer: Buffer.from('a'), filename: 'pod.jpg' }],
    });
    expect(client.users.fetch).toHaveBeenCalledWith('u1');
    const embed = spy.mock.results[0].value;
    expect(embed.toJSON().image?.url).toBe('attachment://pod.jpg');
    const payload = send.mock.calls[0][0];
    expect(payload.files).toHaveLength(1);
    expect(payload.embeds).toBeUndefined(); // converted to components v2
  });

  it('update without photos sets no image', async () => {
    const spy = jest.spyOn(embeds, 'trackingUpdateEmbed');
    spy.mockClear();
    await notifier.sendToTarget(
      { type: 'channel', channelId: 'c1', userId: 'u1', status: 'approved' },
      {
        kind: 'update',
        doc,
        record: makeRecord(),
        status: DeliveryStatus.IN_TRANSIT,
        photos: [],
      },
    );
    expect(client.channels.fetch).toHaveBeenCalledWith('c1');
    expect(spy.mock.results[0].value.toJSON().image).toBeUndefined();
    expect(send.mock.calls[0][0].files).toEqual([]);
  });

  it('displaySwap and autoFailed are plain text', async () => {
    await notifier.sendToOwner('u1', {
      kind: 'displaySwap',
      doc,
      newDisplayCode: 'VN9',
    });
    expect(send.mock.calls[0][0]).toEqual({
      content:
        '🔄 **Notice:** Tracking code `SPXVN123` (Áo khoác) is now tracked as `VN9`!',
    });
    await notifier.sendToOwner('u1', { kind: 'autoFailed', doc, days: 60 });
    expect(send.mock.calls[1][0].content).toBe(
      '❌ Tracker `SPXVN123` (Áo khoác) has been automatically closed after 60 days without updates.',
    );
  });

  it('stale uses the warning embed', async () => {
    const spy = jest.spyOn(embeds, 'staleWarningEmbed');
    await notifier.sendToOwner('u1', { kind: 'stale', doc });
    expect(spy).toHaveBeenCalledWith(doc);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

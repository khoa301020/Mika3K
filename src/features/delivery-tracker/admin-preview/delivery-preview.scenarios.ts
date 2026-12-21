import { sendRich } from '../../../core/telegram/telegram-rich';
import { Inject, Injectable, OnModuleInit, Optional } from '@nestjs/common';
import { AttachmentBuilder, Client } from 'discord.js';
import { InlineKeyboard, InputFile } from 'grammy';
import type { InputMediaPhoto } from 'grammy/types';
import * as QRCode from 'qrcode';
import { TelegramService } from '../../../core/telegram';
import { toV2 } from '../../../shared/components-v2';
import { AdminPreviewRegistry } from '../../admin-preview/admin-preview.registry';
import type {
  PreviewDestination,
  PreviewField,
  PreviewInput,
  PreviewPlatform,
  PreviewScenario,
} from '../../admin-preview/admin-preview.types';
import { samplePhoto } from '../../admin-preview/sample-image';
import { silentPanelText } from '../commands/silent.commands';
import { DeliveryTrackerConstants } from '../delivery-tracker.constants';
import { DeliveryTrackerEmbeds } from '../delivery-tracker.embeds';
import { DeliveryStatus } from '../delivery-tracker.types';
import type { ITrackingRecord } from '../delivery-tracker.types';
import { DiscordTrackingNotifier } from '../notifiers/discord.notifier';
import {
  neutralizeKeyboard,
  TelegramTrackingNotifier,
} from '../notifiers/telegram.notifier';
import type {
  TrackingEvent,
  TrackingPhoto,
} from '../notifiers/tracking-notifier';
import type { DeliveryTrackerDocument } from '../schemas/delivery-tracker.schema';
import { TelegramNotifySettingsService } from '../telegram/telegram-notify-settings.service';
import { TelegramQrHandler } from '../telegram/telegram-qr.handler';
import {
  CB,
  LIST_PAGE_SIZE,
  TelegramTrackFormatter,
} from '../telegram/telegram-track.formatter';
import { TelegramTrackerUiService } from '../telegram/telegram-tracker-ui.service';
import {
  editableRecord,
  isStatus,
  loadSample,
  SAMPLE_CARRIERS,
  SAMPLE_CODES,
  SAMPLE_NAMES,
  SampleCarrier,
} from './delivery-preview.samples';

/** Id of every preview tracker: matches no real tracker. */
export const PREVIEW_TRACKER_ID = '000000000000000000000000';

const ALL_SAMPLES = [...new Set(Object.values(SAMPLE_NAMES).flat())];

const TRACKER_FIELDS: PreviewField[] = [
  {
    key: 'carrier',
    label: 'Hãng',
    type: 'select',
    options: [...SAMPLE_CARRIERS],
  },
  {
    key: 'sample',
    label: 'Mẫu',
    type: 'select',
    options: ALL_SAMPLES,
    help: 'Hãng không có mẫu này thì dùng mẫu đầu tiên của hãng.',
  },
  { key: 'trackingCode', label: 'Mã vận đơn', type: 'text' },
  { key: 'remark', label: 'Ghi chú', type: 'text' },
  {
    key: 'recordIndex',
    label: 'Bản ghi mới nhất (#)',
    type: 'number',
    help: 'Vị trí trong lịch sử mẫu (0 = mới nhất). Bấm "Nạp mẫu" để điền lại bản ghi.',
  },
  {
    key: 'status',
    label: 'Trạng thái',
    type: 'select',
    options: ['auto', ...Object.values(DeliveryStatus)],
    help: 'auto = provider.resolveStatus() trên mẫu.',
  },
  { key: 'record', label: 'Bản ghi (JSON)', type: 'json' },
];

type EventKind = TrackingEvent['kind'];

interface EventPreset {
  id: string;
  label: string;
  description: string;
  kind: EventKind;
  defaults: PreviewInput;
  extraFields?: PreviewField[];
}

const PHOTO_FIELD: PreviewField = {
  key: 'photos',
  label: 'Số ảnh giao hàng',
  type: 'number',
  help: '0–10 ảnh mẫu (sọc màu). 1 ảnh: caption; nhiều ảnh: album + tin chữ.',
};

const EVENT_PRESETS: EventPreset[] = [
  {
    id: 'delivery.update',
    label: 'Cập nhật trung chuyển',
    description:
      'TrackingEvent update thường (bị /silent trung chuyển làm im).',
    kind: 'update',
    defaults: { carrier: 'SPX', sample: 'ongoing', status: 'auto', photos: 0 },
    extraFields: [PHOTO_FIELD],
  },
  {
    id: 'delivery.milestone',
    label: 'Milestone (đang giao / đã giao)',
    description: 'Update với trạng thái mốc: luôn có âm báo.',
    kind: 'update',
    defaults: {
      carrier: 'SPX',
      sample: 'regular',
      status: DeliveryStatus.OUT_FOR_DELIVERY,
      photos: 0,
    },
    extraFields: [PHOTO_FIELD],
  },
  {
    id: 'delivery.reason',
    label: 'Có lý do (giao thất bại)',
    description: 'Update kèm reason của hãng.',
    kind: 'update',
    defaults: {
      carrier: 'SPX',
      sample: 'ongoing',
      status: DeliveryStatus.FAILED,
      photos: 0,
      reason: 'Khách hẹn giao lại vào ngày mai',
    },
    extraFields: [PHOTO_FIELD],
  },
  {
    id: 'delivery.photo',
    label: 'Đã giao + 1 ảnh',
    description: 'Một ảnh: tin nhắn nằm trong caption (≤ 1024 ký tự).',
    kind: 'update',
    defaults: { carrier: 'SPX', sample: 'regular', status: 'auto', photos: 1 },
    extraFields: [PHOTO_FIELD],
  },
  {
    id: 'delivery.album',
    label: 'Đã giao + album ảnh',
    description: 'Nhiều ảnh: album rồi tin chữ riêng.',
    kind: 'update',
    defaults: { carrier: 'SPX', sample: 'regular', status: 'auto', photos: 3 },
    extraFields: [PHOTO_FIELD],
  },
  {
    id: 'delivery.displaySwap',
    label: 'Đổi mã hiển thị',
    description: 'TrackingEvent displaySwap.',
    kind: 'displaySwap',
    defaults: {
      carrier: 'SPX',
      sample: 'ongoing',
      newDisplayCode: 'SPXVN000000000999',
    },
    extraFields: [{ key: 'newDisplayCode', label: 'Mã mới', type: 'text' }],
  },
  {
    id: 'delivery.stale',
    label: 'Lâu không cập nhật',
    description: 'TrackingEvent stale (Telegram có bàn phím tracker).',
    kind: 'stale',
    defaults: { carrier: 'SPX', sample: 'ongoing' },
  },
  {
    id: 'delivery.awaitingPickup',
    label: 'Chưa lấy hàng sau N ngày',
    description: 'TrackingEvent awaitingPickup (có nút tắt nhắc).',
    kind: 'awaitingPickup',
    defaults: { carrier: 'SPX', sample: 'ongoing', days: 2 },
    extraFields: [{ key: 'days', label: 'Số ngày', type: 'number' }],
  },
  {
    id: 'delivery.autoFailed',
    label: 'Tự đóng sau N ngày',
    description: 'TrackingEvent autoFailed.',
    kind: 'autoFailed',
    defaults: { carrier: 'J&T', sample: 'regular', days: 14 },
    extraFields: [{ key: 'days', label: 'Số ngày', type: 'number' }],
  },
];

const BASE_DEFAULTS: PreviewInput = {
  carrier: 'SPX',
  sample: 'ongoing',
  remark: 'Áo khoác (preview)',
  recordIndex: 0,
  status: 'auto',
};

/**
 * Delivery tracker messages for the admin dashboard. Every message is built
 * from an in-memory tracker (never saved) and sent through the real
 * notifiers or formatters, to the owner only.
 */
@Injectable()
export class DeliveryPreviewScenarios implements OnModuleInit {
  constructor(
    @Optional()
    @Inject(AdminPreviewRegistry)
    private readonly registry: AdminPreviewRegistry | null,
    private readonly telegramNotifier: TelegramTrackingNotifier,
    private readonly discordNotifier: DiscordTrackingNotifier,
    private readonly formatter: TelegramTrackFormatter,
    private readonly embeds: DeliveryTrackerEmbeds,
    private readonly quiet: TelegramNotifySettingsService,
    private readonly qr: TelegramQrHandler,
    private readonly ui: TelegramTrackerUiService,
    private readonly telegram: TelegramService,
    private readonly client: Client,
  ) {}

  onModuleInit(): void {
    this.registry?.register(...this.scenarios());
  }

  scenarios(): PreviewScenario[] {
    return [
      ...EVENT_PRESETS.map((p) => this.eventScenario(p)),
      this.infoScenario(),
      this.listScenario(),
      this.silentScenario(),
      this.qrScenario(),
    ];
  }

  // ─── Trackers from samples ──────────────────────────────────

  /** Form values with the record re-read from the chosen sample. */
  async seedTracker(defaults: PreviewInput, input?: PreviewInput) {
    const values = { ...BASE_DEFAULTS, ...defaults, ...(input ?? {}) };
    const carrier = carrierOf(values.carrier);
    values.carrier = carrier;
    if (!values.trackingCode || !input?.trackingCode) {
      values.trackingCode = SAMPLE_CODES[carrier];
    }
    const sample = await loadSample(
      carrier,
      String(values.sample),
      String(values.trackingCode),
    );
    const index = clampInt(values.recordIndex, 0, sample.records.length - 1);
    values.recordIndex = index;
    const record = editableRecord(sample.records[index]);
    if (values.reason) record.reason = str(values.reason);
    delete values.reason;
    values.record = JSON.stringify(record, null, 2);
    return values;
  }

  /** The in-memory tracker and latest record for the form values. */
  async buildTracker(input: PreviewInput): Promise<{
    doc: DeliveryTrackerDocument;
    record: ITrackingRecord;
    status: DeliveryStatus;
  }> {
    const carrier = carrierOf(input.carrier);
    const code = str(input.trackingCode) || SAMPLE_CODES[carrier];
    const sample = await loadSample(carrier, String(input.sample), code);
    const index = clampInt(input.recordIndex, 0, sample.records.length - 1);
    const record = parseRecord(input.record, sample.records[index]);
    const history = sample.records.slice(index + 1).map(editableRecord);
    const status = isStatus(input.status)
      ? input.status
      : sample.provider.resolveStatus(sample.records.slice(index));
    const doc = {
      _id: PREVIEW_TRACKER_ID,
      id: PREVIEW_TRACKER_ID,
      trackingCode: code,
      trackingUrl: sample.provider.getTrackingUrl(code, sample.meta),
      provider: sample.providerName,
      remark: str(input.remark) || 'Preview',
      ownerId: 'preview',
      source: 'telegram',
      broadcastTargets: [],
      records: [record, ...history],
      lastKnownStatus: status,
      lastPolledAt: new Date(),
      lastUpdatedAt: new Date(record.timestamp * 1000),
      isEnded: !!input.isEnded,
      isFailed: !!input.isFailed,
      providerMeta: { ...sample.meta },
      aliasCodes: [],
    } as unknown as DeliveryTrackerDocument;
    return { doc, record, status };
  }

  // ─── TrackingEvent scenarios (real notifiers) ───────────────

  async buildEvent(
    kind: EventKind,
    input: PreviewInput,
  ): Promise<TrackingEvent> {
    const { doc, record, status } = await this.buildTracker(input);
    switch (kind) {
      case 'update':
        return {
          kind,
          doc,
          record,
          status,
          photos: makePhotos(input.photos),
        };
      case 'displaySwap':
        return {
          kind,
          doc,
          newDisplayCode: str(input.newDisplayCode) || 'SPXVN000000000999',
        };
      case 'stale':
        return { kind, doc };
      case 'autoFailed':
      case 'awaitingPickup':
        return { kind, doc, days: clampInt(input.days, 1, 365) };
    }
  }

  private eventScenario(p: EventPreset): PreviewScenario {
    return {
      id: p.id,
      module: 'delivery-tracker',
      label: p.label,
      description: p.description,
      platforms: ['discord', 'telegram'],
      fields: [...TRACKER_FIELDS, ...(p.extraFields ?? [])],
      seed: (input) => this.seedTracker(p.defaults, input),
      render: async (input) => {
        const event = await this.buildEvent(p.kind, input);
        const tg = this.telegramNotifier.describe(event);
        const photos = event.kind === 'update' ? event.photos.length : 0;
        return {
          telegram: {
            text: tg.text,
            length: tg.text.length,
            photos,
            layout: telegramLayout(photos, tg.text.length),
            reply_markup: tg.keyboard,
          },
          discord: discordJson(this.discordNotifier.buildPayload(event)),
        };
      },
      send: async (input, platforms, to) => {
        const event = await this.buildEvent(p.kind, input);
        if (platforms.includes('telegram')) {
          this.requireTelegram();
          await this.telegramNotifier.sendPreview(to.telegramChatId!, event);
        }
        if (platforms.includes('discord')) {
          await this.discordNotifier.sendToOwner(to.discordUserId!, event);
        }
      },
    };
  }

  // ─── /info ─────────────────────────────────────────────────

  private infoScenario(): PreviewScenario {
    return {
      id: 'delivery.info',
      module: 'delivery-tracker',
      label: '/info (chi tiết đơn)',
      description: 'Thẻ chi tiết với lịch sử thu gọn.',
      platforms: ['discord', 'telegram'],
      fields: [
        ...TRACKER_FIELDS,
        { key: 'isEnded', label: 'Đã kết thúc', type: 'checkbox' },
        { key: 'isFailed', label: 'Thất bại', type: 'checkbox' },
      ],
      seed: (input) =>
        this.seedTracker(
          { sample: 'regular', isEnded: false, isFailed: false },
          input,
        ),
      render: async (input) => {
        const { doc } = await this.buildTracker(input);
        const text = this.formatter.info(doc);
        return {
          telegram: {
            text,
            length: text.length,
            reply_markup: this.formatter.trackerKeyboard(doc),
          },
          discord: discordJson(
            toV2({ embeds: [this.embeds.trackerInfoEmbed(doc)] }),
          ),
        };
      },
      send: async (input, platforms, to) => {
        const { doc } = await this.buildTracker(input);
        await this.sendBoth(platforms, to, {
          text: this.formatter.info(doc),
          keyboard: this.formatter.trackerKeyboard(doc),
          discord: toV2({ embeds: [this.embeds.trackerInfoEmbed(doc)] }),
        });
      },
    };
  }

  // ─── /list ─────────────────────────────────────────────────

  async buildList(input: PreviewInput): Promise<DeliveryTrackerDocument[]> {
    const count = clampInt(input.count, 0, 30);
    const remarks = str(input.remarks)
      .split('\n')
      .map((r) => r.trim())
      .filter(Boolean);
    const statuses = Object.values(DeliveryStatus);
    const trackers: DeliveryTrackerDocument[] = [];
    for (let i = 0; i < count; i++) {
      const carrier = SAMPLE_CARRIERS[i % SAMPLE_CARRIERS.length];
      const code = `${SAMPLE_CODES[carrier].slice(0, -2)}${String(i + 1).padStart(2, '0')}`;
      const { doc } = await this.buildTracker({
        carrier,
        sample: SAMPLE_NAMES[carrier][0],
        trackingCode: code,
        remark: remarks[i % Math.max(remarks.length, 1)] ?? `Đơn #${i + 1}`,
        status: statuses[i % statuses.length],
      });
      (doc as any)._id =
        `${PREVIEW_TRACKER_ID.slice(0, -2)}${String(i).padStart(2, '0')}`;
      trackers.push(doc);
    }
    return trackers;
  }

  private listScenario(): PreviewScenario {
    return {
      id: 'delivery.list',
      module: 'delivery-tracker',
      label: '/list (danh sách đơn)',
      description:
        'Danh sách có phân trang; trạng thái xoay vòng qua mọi status.',
      platforms: ['discord', 'telegram'],
      fields: [
        { key: 'count', label: 'Số đơn (0–30)', type: 'number' },
        { key: 'page', label: 'Trang (từ 0)', type: 'number' },
        { key: 'isGroup', label: 'Trong nhóm (Telegram)', type: 'checkbox' },
        {
          key: 'remarks',
          label: 'Ghi chú (mỗi dòng một đơn)',
          type: 'textarea',
        },
      ],
      seed: (input) =>
        Promise.resolve({
          count: 12,
          page: 0,
          isGroup: false,
          remarks: 'Áo khoác\nTai nghe\nSách <b>HTML</b> & ký tự lạ\nỐp lưng',
          ...(input ?? {}),
        }),
      render: async (input) => {
        const list = await this.listMessages(input);
        return {
          telegram: {
            text: list.text,
            length: list.text.length,
            reply_markup: list.keyboard,
          },
          discord: discordJson(list.discord),
        };
      },
      send: async (input, platforms, to) =>
        this.sendBoth(platforms, to, await this.listMessages(input)),
    };
  }

  private async listMessages(input: PreviewInput) {
    const trackers = await this.buildList(input);
    // Each platform pages with its own size.
    const pageOf = (size: number) =>
      clampInt(input.page, 0, Math.ceil(trackers.length / size) - 1);
    const page = pageOf(LIST_PAGE_SIZE);
    return {
      text: this.formatter.list(trackers, page, !!input.isGroup),
      keyboard: trackers.length
        ? this.formatter.listKeyboard(trackers, page)
        : undefined,
      discord: toV2({
        embeds: [
          this.embeds.trackerListEmbed(
            trackers,
            'preview',
            pageOf(DeliveryTrackerConstants.TRACK_LIST_PAGE_SIZE),
          ),
        ],
      }),
    };
  }

  // ─── /silent panels ────────────────────────────────────────

  private silentScenario(): PreviewScenario {
    const messages = (input: PreviewInput) => {
      const settings = {
        quietTransit: !!input.quietTransit,
        quietNight: !!input.quietNight,
      };
      return {
        text: this.quiet.panelText(settings),
        keyboard: this.quiet.panelKeyboard(settings),
        discord: {
          content: silentPanelText(settings, 'your DMs', !!input.saved),
        },
      };
    };
    return {
      id: 'delivery.silent',
      module: 'delivery-tracker',
      label: '/silent (bảng âm báo)',
      description:
        'Bảng /silent của Telegram và /delivery silent của Discord. Không lưu gì.',
      platforms: ['discord', 'telegram'],
      fields: [
        {
          key: 'quietTransit',
          label: 'Im lặng trung chuyển',
          type: 'checkbox',
        },
        { key: 'quietNight', label: 'Im lặng ban đêm', type: 'checkbox' },
        { key: 'saved', label: 'Discord: dòng "✅ Saved."', type: 'checkbox' },
      ],
      seed: (input) =>
        Promise.resolve({
          quietTransit: true,
          quietNight: false,
          saved: false,
          ...(input ?? {}),
        }),
      render: (input) =>
        Promise.resolve().then(() => {
          const m = messages(input);
          return {
            telegram: { text: m.text, reply_markup: m.keyboard },
            discord: m.discord,
          };
        }),
      send: (input, platforms, to) =>
        this.sendBoth(platforms, to, messages(input)),
    };
  }

  // ─── QR reply ──────────────────────────────────────────────

  private qrScenario(): PreviewScenario {
    return {
      id: 'delivery.qr',
      module: 'delivery-tracker',
      label: 'Trả lời QR (mã SPX)',
      description:
        'Tin nhắn có mã SPX → ảnh QR (1 mã) hoặc album + nút (nhiều mã).',
      platforms: ['telegram'],
      fields: [
        {
          key: 'message',
          label: 'Tin nhắn của người dùng',
          type: 'textarea',
          help: 'Bot tìm mã SPX trong đây, như handler thật.',
        },
        { key: 'tracked', label: 'Mã đã được theo dõi', type: 'checkbox' },
      ],
      seed: (input) =>
        Promise.resolve({
          message: 'Tai nghe SPXVN000000000001',
          tracked: false,
          ...(input ?? {}),
        }),
      render: (input) =>
        Promise.resolve().then(() => {
          const found = this.qrCodes(input);
          return {
            telegram: {
              replies:
                found.length === 1
                  ? [
                      {
                        method: 'sendPhoto',
                        caption: this.qrCaption(found[0], input),
                        reply_markup: this.qrKeyboard(found[0], input),
                      },
                    ]
                  : [
                      {
                        method: 'sendMediaGroup',
                        captions: found.map((f) => this.qrCaption(f, input)),
                      },
                      ...(input.tracked
                        ? []
                        : [
                            {
                              method: 'sendMessage',
                              text: 'Bấm để theo dõi:',
                              reply_markup: this.qrTrackRow(found),
                            },
                          ]),
                    ],
            },
          };
        }),
      send: async (input, platforms, to) => {
        if (!platforms.includes('telegram')) return;
        const api = this.requireTelegram();
        const chatId = to.telegramChatId!;
        const found = this.qrCodes(input);
        const images = await Promise.all(
          found.map((f) =>
            QRCode.toBuffer(f.code, { type: 'png', width: 512, margin: 2 }),
          ),
        );
        if (found.length === 1) {
          await api.sendPhoto(
            chatId,
            new InputFile(images[0], `${found[0].code}.png`),
            {
              caption: this.qrCaption(found[0], input),
              parse_mode: 'HTML',
              reply_markup: neutralizeKeyboard(
                this.qrKeyboard(found[0], input),
              ),
            },
          );
          return;
        }
        const media: InputMediaPhoto[] = found.map((f, i) => ({
          type: 'photo',
          media: new InputFile(images[i], `${f.code}.png`),
          caption: this.qrCaption(f, input),
          parse_mode: 'HTML',
        }));
        await api.sendMediaGroup(chatId, media);
        if (!input.tracked) {
          await api.sendMessage(chatId, 'Bấm để theo dõi:', {
            reply_markup: neutralizeKeyboard(this.qrTrackRow(found)),
          });
        }
      },
    };
  }

  private qrCodes(input: PreviewInput) {
    const found = this.qr.findCodes(str(input.message));
    if (!found.length) throw new Error('Không thấy mã SPX nào trong tin nhắn.');
    return found;
  }

  private qrCaption(
    f: { code: string; remark: string | null },
    input: PreviewInput,
  ) {
    return this.ui.qrCaption(
      f.code,
      (input.tracked ? f.remark || 'Đã theo dõi' : f.remark) ?? undefined,
    );
  }

  private qrKeyboard(f: { code: string }, input: PreviewInput): InlineKeyboard {
    if (input.tracked) {
      return this.ui.trackedQrKeyboard({ _id: PREVIEW_TRACKER_ID } as any);
    }
    return new InlineKeyboard().text(
      '📦 Theo dõi đơn này',
      CB.qrTrack + f.code,
    );
  }

  private qrTrackRow(found: { code: string }[]): InlineKeyboard {
    const kb = new InlineKeyboard();
    found.forEach((f, i) => {
      kb.text(`📦 …${f.code.slice(-6)}`, CB.qrTrack + f.code);
      if (i % 2 === 1) kb.row();
    });
    return kb;
  }

  // ─── Sending helpers ───────────────────────────────────────

  private requireTelegram() {
    const api = this.telegram.bot?.api;
    if (!api) throw new Error('Bot Telegram đang tắt trên instance này.');
    return api;
  }

  private async sendBoth(
    platforms: PreviewPlatform[],
    to: PreviewDestination,
    m: { text: string; keyboard?: InlineKeyboard; discord: any },
  ): Promise<void> {
    if (platforms.includes('telegram')) {
      await sendRich(this.requireTelegram(), to.telegramChatId!, m.text, {
        reply_markup: m.keyboard ? neutralizeKeyboard(m.keyboard) : undefined,
      });
    }
    if (platforms.includes('discord')) {
      const user = await this.client.users.fetch(to.discordUserId!);
      await user.send(m.discord);
    }
  }
}

// ─── Pure helpers ────────────────────────────────────────────

/** Form text values (numbers allowed); anything else is empty. */
function str(value: unknown): string {
  if (typeof value === 'string') return value;
  return typeof value === 'number' ? String(value) : '';
}

function carrierOf(value: unknown): SampleCarrier {
  return SAMPLE_CARRIERS.includes(value as SampleCarrier)
    ? (value as SampleCarrier)
    : 'SPX';
}

export function clampInt(value: unknown, min: number, max: number): number {
  const n = Math.trunc(Number(value));
  if (!Number.isFinite(n)) return min;
  return Math.min(Math.max(n, min), Math.max(min, max));
}

/** The form's record JSON, falling back to the sample record. */
export function parseRecord(
  value: unknown,
  fallback: ITrackingRecord | undefined,
): ITrackingRecord {
  const base = editableRecord(fallback);
  if (value === undefined || value === null || value === '') return base;
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch (err) {
      throw new Error(`Bản ghi JSON không hợp lệ: ${(err as Error).message}`);
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Bản ghi phải là một object JSON.');
  }
  const r = { ...base, ...(parsed as Partial<ITrackingRecord>) };
  return {
    ...r,
    status: String(r.status ?? ''),
    description: String(r.description ?? ''),
    timestamp: Number(r.timestamp) || Math.floor(Date.now() / 1000),
    location: r.location ? String(r.location) : null,
    reason: r.reason ? String(r.reason) : undefined,
  };
}

export function makePhotos(value: unknown): TrackingPhoto[] {
  const n = clampInt(value, 0, 10);
  return Array.from({ length: n }, (_, i) => ({
    buffer: samplePhoto(i),
    filename: `delivered_${i + 1}.png`,
  }));
}

/** How Telegram will lay out an update (mirrors the notifier). */
export function telegramLayout(photos: number, _textLength?: number): string {
  if (!photos) return 'sendRichMessage';
  return `sendRichMessage, ${Math.min(photos, 10)} ảnh trong tin`;
}

/** Discord payload as plain JSON (builders serialized, files by name). */
export function discordJson(payload: any): unknown {
  const files = (payload?.files ?? []).map((f: any) =>
    f instanceof AttachmentBuilder
      ? `attachment://${f.name}`
      : String(f?.name ?? f),
  );
  return JSON.parse(
    JSON.stringify({ ...payload, files: files.length ? files : undefined }),
  );
}

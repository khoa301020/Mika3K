import {
  DeliveryProvider,
  DeliveryStatus,
} from '../../src/features/delivery-tracker/delivery-tracker.types';
import {
  CB,
  LIST_PAGE_SIZE,
  TelegramTrackFormatter,
} from '../../src/features/delivery-tracker/telegram/telegram-track.formatter';
import { makeRecord, makeTracker } from './helpers';

const buttons = (kb: any) =>
  kb.inline_keyboard.map((row: any[]) =>
    row.map(
      (b) => b.text + '|' + (b.callback_data ?? b.url ?? b.copy_text?.text),
    ),
  );

const A = '<a href="https://spx.vn/track?tracking_number=SPXVN123">';
const T = '<tg-time unix="1767935244" format="dt">12:07 09/01</tg-time>';

describe('TelegramTrackFormatter', () => {
  const f = new TelegramTrackFormatter();

  describe('escape', () => {
    it('escapes HTML specials and handles null', () => {
      expect(f.escape('<b>"A&B"</b>')).toBe(
        '&lt;b&gt;&quot;A&amp;B&quot;&lt;/b&gt;',
      );
      expect(f.escape(null)).toBe('');
      expect(f.escape(undefined)).toBe('');
      expect(f.escape(5)).toBe('5');
    });
  });

  describe('update', () => {
    const status = DeliveryStatus.IN_TRANSIT;

    it('uses the remark as title and a two-line layout', () => {
      const out = f.update(makeTracker(), makeRecord(), status);
      const lines = out.split('\n');
      expect(lines).toHaveLength(2);
      expect(lines[0]).toBe(`🚚 ${T} ${A}<b>Áo khoác</b></a>`);
      expect(lines[1]).toBe('└ Đơn hàng đang được vận chuyển');
    });

    it('shows only the time for events from today', () => {
      const now = Math.floor(Date.now() / 1000);
      const out = f.update(
        makeTracker(),
        makeRecord({ timestamp: now }),
        status,
      );
      expect(out).toMatch(
        /<tg-time unix="\d+" format="t">\d\d:\d\d<\/tg-time>/,
      );
    });

    it('falls back to the code (display code first) when there is no remark', () => {
      const out = f.update(makeTracker({ remark: '' }), makeRecord(), status);
      expect(out.split('\n')[0]).toMatch(/<b>SPXVN123<\/b><\/a>$/);
      const swapped = f.update(
        makeTracker({ remark: '', providerMeta: { displayCode: 'VN999' } }),
        makeRecord(),
        status,
      );
      expect(swapped).toContain('<b>VN999</b>');
      expect(swapped).not.toContain('<b>SPXVN123</b>');
    });

    it('uses the code when the remark equals the code', () => {
      const out = f.update(
        makeTracker({ remark: 'SPXVN123' }),
        makeRecord(),
        status,
      );
      expect(out).toContain('<b>SPXVN123</b>');
    });

    it('shows "@ X" for the current location', () => {
      const out = f.update(
        makeTracker(),
        makeRecord({ location: 'Bưu cục Q1' }),
        status,
      );
      expect(out).toContain('vận chuyển <i>@ Bưu cục Q1</i>');
    });

    it('shows "→ Y" for the next location', () => {
      const out = f.update(
        makeTracker(),
        makeRecord({ location: '→ DN Mega SOC' }),
        status,
      );
      expect(out).toContain('vận chuyển <i>→ DN Mega SOC</i>');
      expect(out).not.toContain('@');
    });

    it('hides the location when the description already names it (case-insensitive)', () => {
      const here = f.update(
        makeTracker(),
        makeRecord({
          description: 'Đơn hàng đã đến kho 36-DNG Cam Le Hub',
          location: '36-dng cam le hub',
        }),
        status,
      );
      expect(here.split('\n')[1]).toBe(
        '└ Đơn hàng đã đến kho 36-DNG Cam Le Hub',
      );
      const next = f.update(
        makeTracker(),
        makeRecord({ description: 'Đang đến SW SOC', location: '→ SW SOC' }),
        status,
      );
      expect(next).not.toContain('→');
    });

    it('truncates a long location to 30 chars', () => {
      const out = f.update(
        makeTracker(),
        makeRecord({ location: 'L'.repeat(50) }),
        status,
      );
      expect(out).toContain(`<i>@ ${'L'.repeat(29)}…</i>`);
    });

    it('truncates the event to 160 chars and falls back to status', () => {
      const long = f.update(
        makeTracker(),
        makeRecord({ description: 'x'.repeat(200) }),
        status,
      );
      expect(long).toContain(`└ ${'x'.repeat(159)}…`);
      const noDesc = f.update(
        makeTracker(),
        makeRecord({ description: '' }),
        status,
      );
      expect(noDesc).toContain('└ In transit');
    });

    it('adds a reason line only when present, truncated to 120', () => {
      const none = f.update(makeTracker(), makeRecord(), status);
      expect(none).not.toContain('⚠️');
      const out = f.update(
        makeTracker(),
        makeRecord({ reason: 'Khách <hẹn> lại' }),
        status,
      );
      expect(out.split('\n')[2]).toBe('   ⚠️ <i>Khách &lt;hẹn&gt; lại</i>');
      const long = f.update(
        makeTracker(),
        makeRecord({ reason: 'r'.repeat(150) }),
        status,
      );
      expect(long).toContain(`⚠️ <i>${'r'.repeat(119)}…</i>`);
    });

    it('escapes remark, description and location', () => {
      const out = f.update(
        makeTracker({ remark: '<script>' }),
        makeRecord({ description: 'a & b', location: '<x>' }),
        status,
      );
      expect(out).toContain('<b>&lt;script&gt;</b>');
      expect(out).toContain('a &amp; b <i>@ &lt;x&gt;</i>');
      expect(out).not.toContain('<script>');
    });
  });

  describe('info', () => {
    it('shows a waiting line when there are no records', () => {
      const out = f.info(makeTracker());
      expect(out).toContain('⏳ Hãng vận chuyển chưa có cập nhật');
      expect(out).not.toContain('Lịch sử');
      expect(out).toContain(
        '<code>SPXVN123</code> · SPX · <i>nguồn Discord</i>',
      );
    });

    it('prepends the note and renders progress', () => {
      const out = f.info(makeTracker({ source: 'telegram' }), 'Đã thêm');
      expect(out.startsWith('Đã thêm\n\n')).toBe(true);
      expect(out).toContain('nguồn Telegram');
      expect(out).toContain(
        '✅ Tạo đơn › 🔵 <b>Vận chuyển</b> › ⚪ Đang giao › ⚪ Đã giao',
      );
    });

    it('renders the latest record block with optional lines only when present', () => {
      const bare = f.info(makeTracker({ records: [makeRecord()] }));
      expect(bare).toContain(
        '<blockquote>📌 <b>In transit</b>\nĐơn hàng đang được vận chuyển\n🕒 <tg-time unix="1767935244" format="wdt">09/01/2026 12:07</tg-time></blockquote>',
      );
      expect(bare).not.toContain('📍');
      expect(bare).not.toContain('⚠️');
      expect(bare).not.toContain('🏁');

      const full = f.info(
        makeTracker({
          provider: DeliveryProvider.LEX,
          isEnded: true,
          records: [
            makeRecord({
              reason: 'Hẹn lại',
              location: 'Kho A',
              rawData: { shippingProvider: 'Ninja Van' },
            }),
          ],
        }),
      );
      expect(full).toContain('⚠️ Hẹn lại\n📍 Kho A\n🚚 Ninja Van\n🕒');
      expect(full).toContain('🏁 Đơn đã kết thúc');
    });

    it('does not show the LEX carrier line for other providers', () => {
      const out = f.info(
        makeTracker({
          records: [makeRecord({ rawData: { shippingProvider: 'X' } })],
        }),
      );
      expect(out).not.toContain('🚚 X');
    });

    it('puts older records in an expandable history quote', () => {
      const out = f.info(
        makeTracker({
          records: [
            makeRecord(),
            makeRecord({
              status: 'Picked',
              description: 'Lấy hàng',
              location: 'Kho <B>',
            }),
            makeRecord({ status: 'Created', description: 'Tạo đơn' }),
          ],
        }),
      );
      expect(out).toContain('📜 <b>Lịch sử</b>\n<blockquote expandable>');
      expect(out).toContain('<b>Picked</b>\nLấy hàng · <i>Kho &lt;B&gt;</i>');
      expect(out).toContain('<b>Created</b>\nTạo đơn</blockquote>');
    });

    it('stays under the Telegram message limit', () => {
      const records = Array.from({ length: 40 }, () =>
        makeRecord({ description: 'y'.repeat(600) }),
      );
      expect(f.info(makeTracker({ records })).length).toBeLessThanOrEqual(4096);
    });

    it('shows failed statuses without a progress line', () => {
      expect(f.progress(DeliveryStatus.CANCELLED)).toMatch(
        /^<b>.* Đã hủy<\/b>$/,
      );
      expect(f.progress(DeliveryStatus.DELIVERED)).toBe(
        '✅ Tạo đơn › ✅ Vận chuyển › ✅ Đang giao › ✅ Đã giao',
      );
    });
  });

  describe('list', () => {
    it('shows an empty message for user and group', () => {
      expect(f.list([], 0)).toContain('📭 Bạn chưa theo dõi đơn nào.');
      expect(f.list([], 0, true)).toContain('📭 Nhóm chưa theo dõi đơn nào.');
    });

    it('numbers items and paginates', () => {
      const trackers = Array.from({ length: LIST_PAGE_SIZE + 2 }, (_, i) =>
        makeTracker({ _id: `id${i}`, remark: `R${i}`, trackingCode: `C${i}` }),
      );
      const p0 = f.list(trackers, 0);
      expect(p0).toContain(`📋 <b>Đơn của bạn</b> (${LIST_PAGE_SIZE + 2})`);
      expect(p0).toContain('<b>1.</b>');
      expect(p0).toContain(
        '<b>R0</b></a>\n     <code>C0</code> · SPX · Đang vận chuyển',
      );
      expect(p0).toContain('Trang 1/2');
      const p1 = f.list(trackers, 1, true);
      expect(p1).toContain('Đơn của nhóm');
      expect(p1).toContain(`<b>${LIST_PAGE_SIZE + 1}.</b>`);
      expect(p1).not.toContain('<b>R0</b>');
      expect(p1).toContain('Trang 2/2');
    });

    it('has no page footer for a single page', () => {
      expect(f.list([makeTracker()], 0)).not.toContain('Trang');
    });
  });

  describe('lifecycle notices', () => {
    const t = makeTracker({ remark: 'A&B' });

    it('displaySwap', () => {
      expect(f.displaySwap(t, 'VN<1>')).toBe(
        '🔄 ' +
          A +
          '<b>A&amp;B</b></a> (<code>SPXVN123</code>) giờ được theo dõi bằng mã mới <code>VN&lt;1&gt;</code>.',
      );
    });

    it('stale', () => {
      expect(f.stale(t)).toBe(
        '⚠️ ' +
          A +
          '<b>A&amp;B</b></a> (<code>SPXVN123</code>) đã 10+ ngày không có cập nhật. Nếu không cần nữa, bấm 🔕 hoặc gửi /untrack.',
      );
    });

    it('autoFailed', () => {
      expect(f.autoFailed(t, 60)).toBe(
        '❌ ' +
          A +
          '<b>A&amp;B</b></a> (<code>SPXVN123</code>) đã tự đóng sau 60 ngày không có cập nhật.',
      );
    });
  });

  describe('keyboards', () => {
    const id = '65a1b2c3d4e5f6a7b8c9d0e1';

    it('trackerKeyboard for an active tracker', () => {
      expect(buttons(f.trackerKeyboard(makeTracker()))).toEqual([
        [
          '🔗 Trang hãng|https://spx.vn/track?tracking_number=SPXVN123',
          '🔳 Mã QR|t:q:65a1b2c3d4e5f6a7b8c9d0e1',
          `✏️ Ghi chú|${CB.remark}${id}`,
        ],
        [
          `🔄 Làm mới|${CB.refresh}${id}`,
          `📜 Chi tiết|${CB.info}${id}`,
          `🔕 Bỏ theo dõi|${CB.untrackAsk}${id}`,
        ],
      ]);
    });

    it('trackerKeyboard hides refresh when ended and link when no URL', () => {
      const rows = buttons(
        f.trackerKeyboard(
          makeTracker({ isEnded: true, trackingUrl: undefined }),
        ),
      );
      expect(rows.flat().some((b: string) => b.startsWith('🔗'))).toBe(false);
      expect(rows.flat().some((b: string) => b.startsWith('🔄'))).toBe(false);
    });

    it('confirmUntrackKeyboard', () => {
      expect(buttons(f.confirmUntrackKeyboard('x'))).toEqual([
        ['✅ Bỏ theo dõi|t:y:x', '↩️ Không|t:k:x'],
      ]);
    });

    it('listKeyboard: rows of 5 and page navigation', () => {
      const trackers = Array.from({ length: LIST_PAGE_SIZE + 1 }, (_, i) =>
        makeTracker({ _id: `i${i}` }),
      );
      const p0 = buttons(f.listKeyboard(trackers, 0));
      expect(p0[0]).toHaveLength(5);
      expect(p0[0][0]).toBe('1|t:i:i0');
      expect(p0[p0.length - 1]).toEqual(['Sau ▶️|t:l:1']);
      const p1 = buttons(f.listKeyboard(trackers, 1));
      expect(p1[p1.length - 1]).toEqual(['◀️ Trước|t:l:0']);
      const single = buttons(f.listKeyboard(trackers.slice(0, 2), 0));
      expect(single.flat().some((b: string) => b.includes('t:l:'))).toBe(false);
    });
  });
});

import {
  DeliveryProvider,
  DeliveryStatus,
} from '../../src/features/delivery-tracker/delivery-tracker.types';
import {
  byLastUpdate,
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
/** Staircase lines of a rich `<p>` (see `stairs`). */
const lines = (out: string) => out.replace(/^<p>|<\/p>$/g, '').split('<br/>');
const NB = '\u00a0';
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
      const l = lines(out);
      expect(l).toHaveLength(2);
      expect(l[0]).toBe(`🚚 ${T} ${A}<b>Áo khoác</b></a>`);
      expect(l[1]).toBe('└ Đơn hàng đang được vận chuyển');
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
      expect(lines(out)[0]).toMatch(/<b>SPXVN123<\/b><\/a>$/);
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

    it('shows "@ X" for the current location one step further in', () => {
      const out = f.update(
        makeTracker(),
        makeRecord({ location: 'Bưu cục Q1' }),
        status,
      );
      expect(lines(out)[2]).toBe(`${NB.repeat(3)}└ <i>@ Bưu cục Q1</i>`);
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
      expect(lines(here)).toEqual([
        expect.any(String),
        '└ Đơn hàng đã đến kho 36-DNG Cam Le Hub',
      ]);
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
      expect(lines(out)[2]).toBe(
        `${NB.repeat(3)}└ ⚠️ <i>Khách &lt;hẹn&gt; lại</i>`,
      );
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
      expect(out).toContain('└ a &amp; b<br/>');
      expect(out).toContain('<i>@ &lt;x&gt;</i>');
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
      expect(out.startsWith('<p>Đã thêm</p><h3>')).toBe(true);
      expect(out).toContain('nguồn Telegram');
      // Steps reached so far, ending at the current one; none after it.
      expect(out).toContain(
        `<p>✅ Tạo đơn<br/>└ ✅ Lấy hàng<br/>${NB.repeat(3)}└ 🚚 <b>Vận chuyển</b></p>`,
      );
      expect(out).not.toContain('Đang giao');
    });

    it('renders the latest record block with optional lines only when present', () => {
      const bare = f.info(makeTracker({ records: [makeRecord()] }));
      expect(bare).toContain(
        '<aside><b>📌 In transit</b><br/>Đơn hàng đang được vận chuyển<br/>🕒 <tg-time unix="1767935244" format="wdt">09/01/2026 12:07</tg-time></aside>',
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
      expect(full).toContain('⚠️ Hẹn lại<br/>📍 Kho A · 🚚 Ninja Van · 🕒');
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

    it('puts older records in a collapsible history table', () => {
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
      expect(out).toContain('<details><summary>📜 Lịch sử (2)</summary>');
      expect(out).toContain(
        '<b>Picked</b><br/>Lấy hàng<br/><i>Kho &lt;B&gt;</i></td></tr>',
      );
      expect(out).toContain(
        '<b>Created</b><br/>Tạo đơn</td></tr></table></details>',
      );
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
      expect(lines(f.progress(DeliveryStatus.DELIVERED))).toEqual([
        '✅ Tạo đơn',
        '└ ✅ Lấy hàng',
        `${NB.repeat(3)}└ ✅ Vận chuyển`,
        `${NB.repeat(6)}└ ✅ Đang giao`,
        `${NB.repeat(9)}└ ✅ <b>Đã giao</b>`,
      ]);
      expect(f.progress(DeliveryStatus.PENDING)).toBe('⏳ <b>Tạo đơn</b>');
    });
  });

  describe('list', () => {
    it('shows an empty message for user and group', () => {
      expect(f.list([], 0)).toContain('📭 Bạn chưa theo dõi đơn nào.');
      expect(f.list([], 0, true)).toContain('📭 Nhóm chưa theo dõi đơn nào.');
    });

    it('shows icon, remark, code and last update, and paginates', () => {
      const trackers = Array.from({ length: LIST_PAGE_SIZE + 2 }, (_, i) =>
        makeTracker({ _id: `id${i}`, remark: `R${i}`, trackingCode: `C${i}` }),
      );
      const p0 = f.list(trackers, 0);
      expect(p0).toContain(`<h3>📋 Đơn của bạn (${LIST_PAGE_SIZE + 2})</h3>`);
      expect(p0).toContain(
        '<th>#</th><th>Ghi chú</th><th>Mã</th><th>Cập nhật</th>',
      );
      // No numbering; the icon is padded so Android keeps the row short.
      expect(p0).toContain(
        '<tr><td>🚚\u2060\u00a0</td><td>' +
          A +
          'R0</a></td><td><code>C0</code></td><td>–</td></tr>',
      );
      expect(p0).toContain('Mới nhất ở trên');
      expect(p0).toContain('Trang 1/2');
      const p1 = f.list(trackers, 1, true);
      expect(p1).toContain('Đơn của nhóm');
      expect(p1).toContain('>R10<');
      expect(p1).not.toContain('>R0<');
      expect(p1).toContain('Trang 2/2');
    });

    it('shows the last carrier event time', () => {
      const out = f.list([makeTracker({ records: [makeRecord()] })], 0);
      expect(out).toContain(
        '<td><tg-time unix="1767935244" format="d">09/01</tg-time></td>',
      );
    });

    it('byLastUpdate puts the latest update first, never-updated last', () => {
      const t = (ts?: number) =>
        makeTracker({ records: ts ? [makeRecord({ timestamp: ts })] : [] });
      const sorted = [t(100), t(), t(300), t(200)].sort(byLastUpdate);
      expect(sorted.map((x) => x.records[0]?.timestamp)).toEqual([
        300,
        200,
        100,
        undefined,
      ]);
    });

    it('has no page footer for a single page', () => {
      expect(f.list([makeTracker()], 0)).not.toContain('Trang');
    });
  });

  describe('lifecycle notices', () => {
    const t = makeTracker({ remark: 'A&B' });

    it('displaySwap', () => {
      expect(f.displaySwap(t, 'VN<1>')).toBe(
        '<aside>🔄 ' +
          A +
          '<b>A&amp;B</b></a> (<code>SPXVN123</code>) giờ được theo dõi bằng mã mới <code>VN&lt;1&gt;</code>.</aside>',
      );
    });

    it('stale', () => {
      expect(f.stale(t)).toBe(
        '<aside>⚠️ ' +
          A +
          '<b>A&amp;B</b></a> (<code>SPXVN123</code>) đã <b>10+ ngày</b> không có cập nhật.<br/>Nếu không cần nữa, bấm 🔕 hoặc gửi /untrack.</aside>',
      );
    });

    it('autoFailed', () => {
      expect(f.autoFailed(t, 60)).toBe(
        '<aside>❌ ' +
          A +
          '<b>A&amp;B</b></a> (<code>SPXVN123</code>) đã tự đóng sau <b>60 ngày</b> không có cập nhật.</aside>',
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

    it('listKeyboard: one button per order, two per row, page navigation', () => {
      const trackers = Array.from({ length: LIST_PAGE_SIZE + 1 }, (_, i) =>
        makeTracker({
          _id: `i${i}`,
          remark: i === 1 ? 'x'.repeat(30) : `R${i}`,
        }),
      );
      const p0 = buttons(f.listKeyboard(trackers, 0));
      expect(p0[0]).toEqual(['🚚 R0|t:i:i0', `🚚 ${'x'.repeat(23)}…|t:i:i1`]);
      expect(p0.slice(0, -1).flat()).toHaveLength(LIST_PAGE_SIZE);
      expect(p0[p0.length - 1]).toEqual(['Sau »|t:l:1']);
      const p1 = buttons(f.listKeyboard(trackers, 1));
      expect(p1[p1.length - 1]).toEqual(['« Trước|t:l:0']);
      const single = buttons(f.listKeyboard(trackers.slice(0, 2), 0));
      expect(single.flat().some((b: string) => b.includes('t:l:'))).toBe(false);
    });
  });
});

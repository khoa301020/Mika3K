import { DeliveryStatus } from '../../src/features/delivery-tracker/delivery-tracker.types';
import { GhnProvider } from '../../src/features/delivery-tracker/providers/ghn/ghn.provider';
import { JntProvider } from '../../src/features/delivery-tracker/providers/jnt/jnt.provider';
import { SpxProvider } from '../../src/features/delivery-tracker/providers/spx/spx.provider';
import { fixtureJson, fixtureText } from './helpers';

const http = (data: any) => ({
  get: jest.fn().mockResolvedValue({ data }),
  post: jest.fn().mockResolvedValue({ data }),
});

describe('SpxProvider', () => {
  const load = async (name: string) => {
    const p = new SpxProvider(
      http(fixtureJson(`spx/response-example-${name}.json`)) as any,
    );
    const records = await p.fetchTracking('SPXVN123');
    return { p, records };
  };

  it('maps the regular (delivered) sample', async () => {
    const { p, records } = await load('regular');
    expect(records).toHaveLength(20);
    expect(records[0]).toMatchObject({
      code: 'F980',
      trackingUrl: 'https://spx.vn/track?tracking_number=SPXVN123',
      status: 'Delivered',
      description: 'Giao hàng thành công',
      timestamp: 1767935244,
      location: null,
    });
    // R00 means "no reason"; empty epod gives no photos
    expect(records[0].reason).toBeUndefined();
    expect(records[0].photoUrls).toBeUndefined();
    expect(records[2].location).toBe('36-DNG Cam Le Hub');
    expect(p.resolveStatus(records)).toBe(DeliveryStatus.DELIVERED);
  });

  it('uses the next location with an arrow when there is no current one', async () => {
    const { p, records } = await load('ongoing');
    expect(records[0].location).toBe('20-HNI Cau Giay 4 Hub'); // current wins
    expect(records[2].location).toBe('→ 20-HNI Nam Tu Liem Bulky Hub');
    expect(records[3].location).toBeNull();
    expect(p.resolveStatus(records)).toBe(DeliveryStatus.IN_TRANSIT);
  });

  it('resolves a returned parcel', async () => {
    const { p, records } = await load('return-midway');
    expect(records[0].status).toBe('Returned to Sender');
    expect(p.resolveStatus(records)).toBe(DeliveryStatus.RETURNED);
  });

  it('maps reason, epod and description fallbacks', async () => {
    const raw = {
      tracking_code: 'X1',
      tracking_name: 'Failed Delivery',
      description: '  ',
      buyer_description: '',
      seller_description: ' Seller text ',
      actual_time: 1,
      reason_code: 'R12',
      reason_desc: ' Khách hẹn lại ',
      epod: 'https://img/pod.jpg',
      current_location: { location_name: ' ' },
      next_location: { location_name: '' },
      milestone_code: 99,
    };
    const p = new SpxProvider(
      http({
        retcode: 0,
        data: { sls_tracking_info: { records: [raw] } },
      }) as any,
    );
    const [r] = await p.fetchTracking('SPXVN1');
    expect(r.description).toBe('Seller text');
    expect(r.reason).toBe('Khách hẹn lại');
    expect(r.photoUrls).toEqual(['https://img/pod.jpg']);
    expect(r.location).toBeNull();
    expect(p.resolveStatus([r])).toBe(DeliveryStatus.IN_TRANSIT);
  });

  it('throws on a non-zero retcode', async () => {
    const p = new SpxProvider(
      http({ retcode: 1, message: 'not found' }) as any,
    );
    await expect(p.fetchTracking('SPXVN1')).rejects.toThrow('not found');
  });

  it('detects SPX codes', () => {
    const p = new SpxProvider(http({}) as any);
    expect(p.detectProvider('spxvn0123')).toBe(true);
    expect(p.detectProvider('GYP8X3D4')).toBe(false);
  });
});

describe('GhnProvider', () => {
  const load = async (name: string) => {
    const client = http(fixtureJson(`ghn/response-example-${name}.json`));
    const p = new GhnProvider(client as any);
    const records = await p.fetchTracking('GYP8X3D4');
    return { p, records, client };
  };

  it('maps the regular sample newest first', async () => {
    const { p, records, client } = await load('regular');
    expect(client.post.mock.calls[0][1]).toEqual({ order_code: 'GYP8X3D4' });
    expect(records).toHaveLength(29);
    expect(records[0]).toMatchObject({
      code: 'DELIVER_IN_TRIP',
      trackingUrl: 'https://donhang.ghn.vn/?order_code=GYP8X3D4',
      status: 'Giao hàng thành công',
      description: 'Đơn hàng được giao thành công tại xxxx Quận Cẩm Lệ Đà Nẵng',
      timestamp: Math.floor(Date.parse('2026-01-11T08:41:56.211Z') / 1000),
      location: null, // executor only shown while delivering
    });
    for (let i = 1; i < records.length; i++) {
      expect(records[i - 1].timestamp).toBeGreaterThanOrEqual(
        records[i].timestamp,
      );
    }
    expect(p.resolveStatus(records)).toBe(DeliveryStatus.DELIVERED);
  });

  it('shows the shipper only for delivering events', async () => {
    const { records } = await load('regular');
    const delivering = records.find((r) => r.rawData.status === 'delivering')!;
    expect(delivering.location).toBe('Shipper xxxx Tiến - xxxx 7318');
    expect(
      records
        .filter((r) => r.rawData.status !== 'delivering')
        .every((r) => r.location === null),
    ).toBe(true);
  });

  it('resolves an ongoing sample as in transit', async () => {
    const { p, records } = await load('ongoing');
    expect(records[0].description).toBe(
      'Đơn hàng lưu tại Kho Trung Chuyển Hồ Chí Minh 01',
    );
    expect(p.resolveStatus(records)).toBe(DeliveryStatus.IN_TRANSIT);
  });

  it('falls back to status_name without an address and throws without logs', async () => {
    const log = {
      action_code: 'A',
      status: 'picking',
      status_name: 'Đang lấy hàng',
      action_at: '2026-01-01T00:00:00Z',
    };
    const p = new GhnProvider(http({ data: { tracking_logs: [log] } }) as any);
    const [r] = await p.fetchTracking('GYP8X3D4');
    expect(r.description).toBe('Đang lấy hàng');
    expect(p.resolveStatus([r])).toBe(DeliveryStatus.PENDING);
    await expect(
      new GhnProvider(http({ data: null }) as any).fetchTracking('X'),
    ).rejects.toThrow('Invalid order code');
  });
});

describe('JntProvider', () => {
  const html = fixtureText('jnt/response-example.html');

  it('parses the sample HTML newest first', async () => {
    const client = http(html);
    const p = new JntProvider(client as any);
    const records = await p.fetchTracking('123456789012', { phone: '1234' });
    expect(client.get.mock.calls[0][0]).toBe(
      'https://jtexpress.vn/vi/tracking?type=track&billcode=123456789012&cellphone=1234',
    );
    expect(records).toHaveLength(10);
    expect(records[0]).toEqual({
      trackingUrl:
        'https://jtexpress.vn/vi/tracking?type=track&billcode=123456789012&cellphone=1234',
      timestamp: Math.floor(Date.parse('2025-12-22T20:44:10+07:00') / 1000),
      status: 'Cập nhật',
      description: 'Đơn hàng đã ký nhận. Người ký nhận là:【Người Nhận】',
      location: null,
    });
    expect(records[9].description).toMatch(
      /^Nhân viên【Shipper B】 của bưu cục/,
    );
    expect(p.resolveStatus(records)).toBe(DeliveryStatus.DELIVERED);
    expect(p.resolveStatus(records.slice(1))).toBe(
      DeliveryStatus.OUT_FOR_DELIVERY,
    );
    expect(p.resolveStatus(records.slice(2))).toBe(DeliveryStatus.IN_TRANSIT);
    expect(p.resolveStatus([])).toBe(DeliveryStatus.PENDING);
  });

  it('requires the 4-digit phone suffix', async () => {
    const p = new JntProvider(http(html) as any);
    await expect(p.fetchTracking('123456789012')).rejects.toThrow('4 số cuối');
  });

  it('parseInput reads the phone from the code or the remark', () => {
    const p = new JntProvider(http('') as any);
    expect(p.parseInput('123456789012-3699', 'Giày')).toEqual({
      cleanCode: '123456789012',
      cleanRemark: 'Giày',
      meta: { phone: '3699' },
    });
    expect(p.parseInput('123456789012', '5265 Giày')).toEqual({
      cleanCode: '123456789012',
      cleanRemark: 'Giày',
      meta: { phone: '5265' },
    });
    expect(() => p.parseInput('123456789012', 'Giày')).toThrow();
  });
});

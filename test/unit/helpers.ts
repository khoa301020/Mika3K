import * as fs from 'fs';
import * as path from 'path';
import {
  DeliveryProvider,
  DeliveryStatus,
  ITrackingRecord,
} from '../../src/features/delivery-tracker/delivery-tracker.types';
import type { DeliveryTrackerDocument } from '../../src/features/delivery-tracker/schemas/delivery-tracker.schema';

export const FIXTURES = path.join(__dirname, '..', 'fixtures');

export function fixtureJson<T = any>(rel: string): T {
  return JSON.parse(fs.readFileSync(path.join(FIXTURES, rel), 'utf8'));
}

export function fixtureText(rel: string): string {
  return fs.readFileSync(path.join(FIXTURES, rel), 'utf8');
}

/** 2026-01-09 05:07:24 UTC = 12:07 09/01 in Asia/Ho_Chi_Minh. */
export const TS = 1767935244;

export function makeTracker(
  over: Partial<Record<keyof DeliveryTrackerDocument, any>> = {},
): DeliveryTrackerDocument {
  return {
    _id: '65a1b2c3d4e5f6a7b8c9d0e1',
    trackingCode: 'SPXVN123',
    provider: DeliveryProvider.SPX,
    remark: 'Áo khoác',
    trackingUrl: 'https://spx.vn/track?tracking_number=SPXVN123',
    lastKnownStatus: DeliveryStatus.IN_TRANSIT,
    ownerId: 'u1',
    source: 'discord',
    records: [],
    broadcastTargets: [],
    isEnded: false,
    isFailed: false,
    lastUpdatedAt: new Date(),
    ...over,
  } as any;
}

export function makeRecord(
  over: Partial<ITrackingRecord> = {},
): ITrackingRecord {
  return {
    status: 'In transit',
    description: 'Đơn hàng đang được vận chuyển',
    timestamp: TS,
    location: null,
    ...over,
  };
}

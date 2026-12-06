import { DeliveryProvider, DeliveryStatus } from '../delivery-tracker.types';
import type { ITrackingRecord } from '../delivery-tracker.types';
import { GhnProvider } from '../providers/ghn/ghn.provider';
import { JntProvider } from '../providers/jnt/jnt.provider';
import { SpxProvider } from '../providers/spx/spx.provider';
/* eslint-disable @typescript-eslint/no-require-imports -- samples load lazily */
import type { ITrackerProvider } from '../providers/tracker-provider.interface';

export const SAMPLE_CARRIERS = ['SPX', 'GHN', 'J&T'] as const;
export type SampleCarrier = (typeof SAMPLE_CARRIERS)[number];

export const SAMPLE_NAMES: Record<SampleCarrier, string[]> = {
  SPX: ['ongoing', 'regular', 'return-midway'],
  GHN: ['ongoing', 'regular'],
  'J&T': ['regular'],
};

export const SAMPLE_CODES: Record<SampleCarrier, string> = {
  SPX: 'SPXVN000000000001',
  GHN: 'GHNPREVIEW01',
  'J&T': '860000000001',
};

/** Records of a sample, newest first, as the real provider maps them. */
export interface LoadedSample {
  provider: ITrackerProvider;
  providerName: DeliveryProvider;
  records: ITrackingRecord[];
  meta: Record<string, any>;
}

/** HTTP stub answering every request with the sample body. */
function stubHttp(data: unknown): any {
  return {
    get: () => Promise.resolve({ data }),
    post: () => Promise.resolve({ data }),
  };
}

/**
 * Runs a stored carrier response through the real provider mapping.
 * Samples are imported lazily so they cost nothing until used.
 */
export async function loadSample(
  carrier: SampleCarrier,
  name: string,
  code: string,
): Promise<LoadedSample> {
  const pick = <T>(samples: Record<string, T>): T =>
    samples[name] ?? samples[SAMPLE_NAMES[carrier][0]];
  switch (carrier) {
    case 'SPX': {
      const { SPX_SAMPLES } =
        require('./samples/spx') as typeof import('./samples/spx');
      const provider = new SpxProvider(stubHttp(pick(SPX_SAMPLES)));
      return {
        provider,
        providerName: DeliveryProvider.SPX,
        records: await provider.fetchTracking(code),
        meta: {},
      };
    }
    case 'GHN': {
      const { GHN_SAMPLES } =
        require('./samples/ghn') as typeof import('./samples/ghn');
      const provider = new GhnProvider(stubHttp(pick(GHN_SAMPLES)));
      return {
        provider,
        providerName: DeliveryProvider.GHN,
        records: await provider.fetchTracking(code),
        meta: {},
      };
    }
    case 'J&T': {
      const { JNT_SAMPLES } =
        require('./samples/jnt') as typeof import('./samples/jnt');
      const provider = new JntProvider(stubHttp(pick(JNT_SAMPLES)));
      const meta = { phone: '0000' };
      return {
        provider,
        providerName: DeliveryProvider.JNT,
        records: await provider.fetchTracking(code, meta),
        meta,
      };
    }
    default:
      throw new Error(`Unknown carrier ${String(carrier)}`);
  }
}

/** A record as the form shows it: no raw carrier payload. */
export function editableRecord(
  record: ITrackingRecord | undefined,
): ITrackingRecord {
  if (!record) {
    return {
      status: 'Cập nhật',
      description: 'Đơn hàng đang được vận chuyển',
      timestamp: Math.floor(Date.now() / 1000),
      location: null,
    };
  }
  const { rawData: _raw, ...rest } = record;
  return rest;
}

export function isStatus(value: unknown): value is DeliveryStatus {
  return Object.values(DeliveryStatus).includes(value as DeliveryStatus);
}

import { Injectable, Logger } from '@nestjs/common';
import { AppHttpService } from '../../../../shared/http';
import {
  DeliveryProvider,
  DeliveryStatus,
  ITrackingRecord,
} from '../../delivery-tracker.types';
import { ITrackerProvider } from '../tracker-provider.interface';
import { ISpxRecord, ISpxResponse } from './spx.types';

/** SPX milestone codes → universal DeliveryStatus */
const SPX_MILESTONE_STATUS: Record<number, DeliveryStatus> = {
  1: DeliveryStatus.PENDING,
  2: DeliveryStatus.INTERNATIONAL_PROCESSING,
  3: DeliveryStatus.CROSS_BORDER_TRANSIT,
  4: DeliveryStatus.CUSTOMS_CLEARANCE,
  5: DeliveryStatus.IN_TRANSIT,
  6: DeliveryStatus.OUT_FOR_DELIVERY,
  8: DeliveryStatus.DELIVERED,
  9: DeliveryStatus.CANCELLED,
  10: DeliveryStatus.RETURNED,
};

const SPX_API_URL = 'https://spx.vn/shipment/order/open/order/get_order_info';

const SPX_TRACKING_URL = 'https://spx.vn/track';

@Injectable()
export class SpxProvider implements ITrackerProvider {
  private readonly logger = new Logger(SpxProvider.name);

  readonly providerName = DeliveryProvider.SPX;
  readonly pollingCron = '0 */10 * * * *'; // Every 10 minutes
  readonly pollingDelayMs = 2000;
  readonly codePrefixes = ['SPXVN', 'VN'];

  getTrackingUrl(code: string, _meta?: Record<string, any>): string {
    return `${SPX_TRACKING_URL}?tracking_number=${code}`;
  }

  constructor(private readonly httpService: AppHttpService) {}

  detectProvider(code: string): boolean {
    const upper = code.toUpperCase();
    return this.codePrefixes.some((prefix) => upper.startsWith(prefix));
  }

  async fetchTracking(code: string): Promise<ITrackingRecord[]> {
    const { data: response } = await this.httpService.get<ISpxResponse>(
      `${SPX_API_URL}?spx_tn=${code}&language_code=vi`,
    );

    if (response.retcode !== 0 || !response.data?.sls_tracking_info?.records) {
      throw new Error(response.message || 'Invalid tracking data');
    }

    return response.data.sls_tracking_info.records.map((record) =>
      this.mapRecord(code, record),
    );
  }

  resolveStatus(records: ITrackingRecord[]): DeliveryStatus {
    if (!records.length) return DeliveryStatus.PENDING;

    const latestRaw = records[0]?.rawData as ISpxRecord | undefined;
    if (!latestRaw) return DeliveryStatus.IN_TRANSIT;

    return (
      SPX_MILESTONE_STATUS[latestRaw.milestone_code] ??
      DeliveryStatus.IN_TRANSIT
    );
  }

  private mapRecord(code: string, raw: ISpxRecord): ITrackingRecord {
    const here = raw.current_location?.location_name?.trim();
    const next = raw.next_location?.location_name?.trim();
    const reason =
      raw.reason_code && raw.reason_code !== 'R00'
        ? raw.reason_desc?.trim() || undefined
        : undefined;
    const epod = raw.epod?.trim();
    return {
      code: raw.tracking_code,
      trackingUrl: this.getTrackingUrl(code),
      // status stays tracking_name: diffRecords keys on it
      status: raw.tracking_name,
      // `description` is the detailed hub text ("Đơn hàng đã xuất khỏi kho");
      // buyer/seller texts are shorter summaries of the same event.
      description:
        raw.description?.trim() ||
        raw.buyer_description?.trim() ||
        raw.seller_description?.trim() ||
        raw.tracking_name,
      timestamp: raw.actual_time,
      // Where it is, or else where it is heading
      location: here || (next ? `→ ${next}` : null),
      reason,
      photoUrls: epod?.startsWith('http') ? [epod] : undefined,
      rawData: raw,
    };
  }
}

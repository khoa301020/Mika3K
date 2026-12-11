import { DeliveryProvider } from '../../src/features/delivery-tracker/delivery-tracker.types';
import {
  PROVIDER_FAILURE_THRESHOLD,
  ProviderHealthService,
} from '../../src/features/delivery-tracker/provider-health.service';

const axiosError = () =>
  Object.assign(new Error('Request failed with status code 503'), {
    isAxiosError: true,
    response: { status: 503 },
  });

function setup() {
  const sent: string[] = [];
  const service = new ProviderHealthService(
    {
      get: (k: string) => (k === 'TELEGRAM_OWNER_ID' ? '42' : undefined),
    } as any,
    {
      bot: {
        api: { sendMessage: (_: string, t: string) => sent.push(t) },
      },
    } as any,
    { isReady: () => false } as any,
  );
  return { service, sent };
}

const flush = () => new Promise((r) => setImmediate(r));

describe('ProviderHealthService', () => {
  it('alerts the owner once at the threshold, and again on recovery', async () => {
    const { service, sent } = setup();
    for (let i = 0; i < PROVIDER_FAILURE_THRESHOLD + 3; i++) {
      service.recordFailure(DeliveryProvider.SPX, axiosError());
    }
    await flush();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('SPX');
    expect(sent[0]).toContain('HTTP 503');
    expect(service.snapshot().find((p) => p.provider === 'SPX')?.status).toBe(
      'down',
    );

    service.recordSuccess(DeliveryProvider.SPX);
    await flush();
    expect(sent).toHaveLength(2);
    expect(sent[1]).toContain('hoạt động lại');
  });

  it('ignores invalid-code errors and resets on success', async () => {
    const { service, sent } = setup();
    for (let i = 0; i < PROVIDER_FAILURE_THRESHOLD * 2; i++) {
      service.recordFailure(
        DeliveryProvider.SPX,
        new Error('Invalid order code'),
      );
    }
    service.recordFailure(
      DeliveryProvider.SPX,
      new TypeError('x of undefined'),
    );
    service.recordSuccess(DeliveryProvider.SPX);
    await flush();
    expect(sent).toHaveLength(0);
    const spx = service.snapshot().find((p) => p.provider === 'SPX');
    expect(spx?.status).toBe('ok');
    expect(spx?.consecutiveFailures).toBe(0);
  });

  it('reports untouched providers as unknown', () => {
    const { service } = setup();
    expect(service.snapshot().every((p) => p.status === 'unknown')).toBe(true);
  });
});

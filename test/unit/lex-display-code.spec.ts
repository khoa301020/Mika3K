import { LexProvider } from '../../src/features/delivery-tracker/providers/lex/lex.provider';

const provider = (trackingNumber: string) =>
  new LexProvider(
    {
      post: jest.fn().mockResolvedValue({
        data: {
          success: true,
          data: {
            trackingNumber,
            timeline: [
              {
                status: 'cb_handover_to_last_mile',
                processTime: 1797441240000,
                shippingProvider: 'SLK-CC',
              },
            ],
          },
        },
      }),
    } as any,
    { get: jest.fn().mockResolvedValue('c') } as any,
  );

describe('LexProvider display code', () => {
  it('reports the domestic number the detail API answers with, once', async () => {
    const p = provider('JNTXB1016532527');
    await p.fetchTracking('531625434264236_79054548477459');
    expect(p.takeDisplayCode('531625434264236_79054548477459')).toBe(
      'JNTXB1016532527',
    );
    expect(p.takeDisplayCode('531625434264236_79054548477459')).toBeUndefined();
  });
  it('reports nothing when the code is unchanged', async () => {
    const p = provider('LEXST1101907094VN');
    await p.fetchTracking('LEXST1101907094VN');
    expect(p.takeDisplayCode('LEXST1101907094VN')).toBeUndefined();
  });
});

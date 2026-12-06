import { DeliveryProvider } from '../../src/features/delivery-tracker/delivery-tracker.types';
import { TelegramQrHandler } from '../../src/features/delivery-tracker/telegram/telegram-qr.handler';

const handler = new TelegramQrHandler(
  {} as any,
  {} as any,
  { codePrefixes: ['SPXVN', 'VN'] } as any,
  { detectProvider: () => DeliveryProvider.SPX } as any,
  {} as any,
  {} as any,
);

describe('TelegramQrHandler.findCodes', () => {
  const code = 'SPXVN000000000001';

  it('takes the rest of the message as remark for a single code', () => {
    expect(handler.findCodes(`${code} Tai nghe`)).toEqual([
      { code, remark: 'Tai nghe' },
    ]);
    expect(handler.findCodes(`Tai nghe ${code}`)).toEqual([
      { code, remark: 'Tai nghe' },
    ]);
    expect(handler.findCodes(`Tai nghe ${code} màu đỏ`)).toEqual([
      { code, remark: 'Tai nghe màu đỏ' },
    ]);
    expect(handler.findCodes(code)).toEqual([{ code, remark: null }]);
  });

  it('gives each code the text up to the next one', () => {
    const other = 'SPXVN000000000002';
    expect(handler.findCodes(`${code} Áo\n${other} - Quần`)).toEqual([
      { code, remark: 'Áo' },
      { code: other, remark: 'Quần' },
    ]);
  });
});

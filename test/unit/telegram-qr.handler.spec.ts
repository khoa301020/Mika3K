import { stripCodes } from '../../src/features/delivery-tracker/delivery-tracker.service';
import { DeliveryProvider } from '../../src/features/delivery-tracker/delivery-tracker.types';
import {
  hasNoTrackFlag,
  TelegramQrHandler,
} from '../../src/features/delivery-tracker/telegram/telegram-qr.handler';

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

describe('--no-tracking flag', () => {
  const code = 'SPXVN000000000001';
  it('is detected in its spellings and never ends up in the remark', () => {
    for (const flag of [
      '--no-tracking',
      '--no--tracking',
      '--notrack',
      '--no-track',
    ]) {
      const text = `${code} Tai nghe ${flag}`;
      expect(hasNoTrackFlag(text)).toBe(true);
      expect(handler.findCodes(text)).toEqual([{ code, remark: 'Tai nghe' }]);
    }
    expect(handler.findCodes(`--no-tracking ${code}`)).toEqual([
      { code, remark: null },
    ]);
  });

  it('is not detected in ordinary text', () => {
    expect(hasNoTrackFlag(`${code} Tai nghe`)).toBe(false);
    expect(hasNoTrackFlag(`${code} no tracking`)).toBe(false);
  });
});

describe('stripCodes', () => {
  it('removes the tracker code from a remark', () => {
    expect(
      stripCodes('SPXVN06143202535C 2kg đường', ['SPXVN06143202535C']),
    ).toBe('2kg đường');
    expect(stripCodes('Mật ong - spxvn061 ', ['SPXVN061'])).toBe('Mật ong');
    expect(stripCodes('VN999', ['SPXVN1', 'VN999'])).toBe('');
    expect(stripCodes('Áo khoác', ['SPXVN1', undefined])).toBe('Áo khoác');
  });
});

import {
  parseFreeUntil,
  parseSearchResults,
} from '../../src/features/steam-free/steam-free.parse';
import {
  telegramDealHtml,
  timeLeft,
} from '../../src/features/steam-free/steam-free.messages';
import { offerKey } from '../../src/features/steam-free/steam-free.service';

const row = (id: string, title: string, discount: string, price: string) =>
  ` <a href="https://store.steampowered.com/app/${id}/X/?snr=1" data-ds-appid="${id}" class="search_result_row"> <span class="title">${title}</span> <div class="discount_block" data-discount="${discount}"><div class="discount_original_price">${price}</div></div> </a>`;

describe('steam-free parse', () => {
  it('keeps only 100% discounted apps', () => {
    const hits = parseSearchResults(
      row('1', 'Free &amp; Fun', '100', '$9.99') +
        row('2', 'Half Off', '50', '$4.99'),
    );
    expect(hits).toEqual([
      {
        appId: '1',
        name: 'Free & Fun',
        url: 'https://store.steampowered.com/app/1/X/',
        originalPrice: '$9.99',
      },
    ]);
  });

  it('reads the end date in UTC', () => {
    const now = new Date('2026-12-09T00:00:00Z');
    expect(
      parseFreeUntil(
        'Free to keep when you get it before Dec 25 @ 6:00pm.',
        now,
      ),
    ).toEqual(new Date('2026-12-25T18:00:00Z'));
    expect(
      parseFreeUntil(
        'Free to keep when you get it before Jan 2 @ 12:30am',
        now,
      ),
    ).toEqual(new Date('2027-01-02T00:30:00Z'));
    expect(
      parseFreeUntil('get it before Mar 3, 2027 @ 10:00am', now),
    ).toBeNull();
    expect(
      parseFreeUntil(
        'Free to keep when you get it before Mar 3, 2027 @ 10:00am',
        now,
      ),
    ).toEqual(new Date('2027-03-03T10:00:00Z'));
  });
});

describe('steam-free messages', () => {
  const deal = {
    appId: '1',
    name: 'A <B>',
    type: 'dlc',
    baseGame: 'Base',
    url: 'https://store.steampowered.com/app/1/',
    image: 'https://x/h.jpg',
    originalPrice: '$9.99',
    endsAt: new Date('2026-12-11T03:00:00Z'),
  };

  it('renders the Telegram card', () => {
    const html = telegramDealHtml(deal, new Date('2026-12-09T00:00:00Z'));
    expect(html).toContain('A &lt;B&gt;');
    expect(html).toContain('DLC của Base');
    expect(html).toContain('<s>$9.99</s>');
    expect(html).toContain('còn 2 ngày 3 giờ');
    expect(html).toContain('tg://photo?id=img');
  });

  it('formats time left and offer keys', () => {
    const now = new Date('2026-12-09T00:00:00Z');
    expect(timeLeft(new Date('2026-12-09T05:00:00Z'), now)).toBe('còn 5 giờ');
    expect(timeLeft(new Date('2026-12-08T00:00:00Z'), now)).toBe('đã hết hạn');
    expect(offerKey(deal)).toBe('1:2026-12-11');
    expect(offerKey({ appId: '2', endsAt: null })).toBe('2:-');
  });
});

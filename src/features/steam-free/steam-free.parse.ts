/**
 * Pure parsers for the Steam store: search results (free-to-keep specials)
 * and the "Free to keep when you get it before …" line on an app page.
 */

export interface ISteamSearchHit {
  appId: string;
  name: string;
  url: string;
  /** Regular price as shown by the store, e.g. "$24.20". */
  originalPrice: string | null;
}

const decode = (s: string) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();

/**
 * Rows of `/search/results/?maxprice=free&specials=1`: items discounted to
 * zero. Free weekends keep their price, so they never appear here; only rows
 * with a 100% discount count (free-to-play games carry no discount block).
 */
export function parseSearchResults(html: string): ISteamSearchHit[] {
  const out: ISteamSearchHit[] = [];
  const rows = html.split('<a href="').slice(1);
  for (const row of rows) {
    const appId = /data-ds-appid="(\d+)"/.exec(row)?.[1];
    if (!appId) continue; // bundles / subs
    if (!/data-discount="100"/.test(row)) continue;
    const name = /<span class="title">([^<]*)<\/span>/.exec(row)?.[1];
    const url = row.slice(0, row.indexOf('"')).split('?')[0];
    const price = /discount_original_price">([^<]*)</.exec(row)?.[1];
    out.push({
      appId,
      name: decode(name ?? `App ${appId}`),
      url,
      originalPrice: price ? decode(price) : null,
    });
  }
  return out;
}

const MONTHS = [
  'jan',
  'feb',
  'mar',
  'apr',
  'may',
  'jun',
  'jul',
  'aug',
  'sep',
  'oct',
  'nov',
  'dec',
];

/**
 * End of the offer from an app page fetched with `timezoneOffset=0,0`
 * (times in UTC). Steam writes "Dec 25 @ 6:00pm", or "Jan 2, 2027 @ …"
 * when the year differs; without a year, a date already past is next year.
 */
export function parseFreeUntil(html: string, now = new Date()): Date | null {
  const m =
    /Free to keep when you get it before\s+([A-Za-z]{3})\w*\s+(\d{1,2})(?:,\s*(\d{4}))?\s*@\s*(\d{1,2}):(\d{2})\s*([ap]m)/i.exec(
      html,
    );
  if (!m) return null;
  const month = MONTHS.indexOf(m[1].toLowerCase());
  if (month < 0) return null;
  let hour = Number(m[4]) % 12;
  if (m[6].toLowerCase() === 'pm') hour += 12;
  const at = (year: number) =>
    new Date(Date.UTC(year, month, Number(m[2]), hour, Number(m[5])));
  if (m[3]) return at(Number(m[3]));
  const y = now.getUTCFullYear();
  const d = at(y);
  // A few days of slack: the page may lag the real end.
  return d.getTime() < now.getTime() - 7 * 86400_000 ? at(y + 1) : d;
}

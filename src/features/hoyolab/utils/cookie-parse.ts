/** Cookies HoYoLAB needs: account (check-in, redeem) and ltoken (notes). */
export const HOYOLAB_COOKIE_KEYS = [
  'cookie_token_v2',
  'account_id_v2',
  'account_mid_v2',
  'ltoken_v2',
  'ltuid_v2',
  'ltmid_v2',
  'cookie_token',
  'account_id',
  'ltoken',
  'ltuid',
] as const;

const safeDecode = (v: string): string => {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
};

/**
 * Accepts whatever the user pastes: a `k=v; k=v` string, a raw
 * `Cookie: …` header line, a cURL command from DevTools ("Copy as cURL"),
 * or a JSON export from a cookie extension (`[{ name, value }]`).
 */
export function parseCookieInput(input: string): Record<string, string> {
  const text = input.trim();
  const out: Record<string, string> = {};

  if (text.startsWith('[') || text.startsWith('{')) {
    try {
      const json = JSON.parse(text);
      const list = Array.isArray(json) ? json : [json];
      for (const c of list)
        if (c && typeof c.name === 'string' && c.value != null)
          out[c.name.trim()] = safeDecode(String(c.value).trim());
      return out;
    } catch {
      // Not JSON after all, fall through.
    }
  }

  // cURL: -H 'cookie: …' / -b '…'; header line: "Cookie: …".
  const curl =
    /(?:-H\s+['"]cookie:\s*|(?:-b|--cookie)\s+['"])([^'"]+)['"]/i.exec(text);
  const body = curl ? curl[1] : text.replace(/^cookie:\s*/i, '');

  for (const part of body.split(/;|\n/)) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (key && value) out[safeDecode(key)] = safeDecode(value);
  }
  return out;
}

export type CookieCheck =
  { ok: true; cookie: string } | { ok: false; reason: string };

/** Keep only the HoYoLAB keys and say what is missing, in Vietnamese. */
export function normalizeHoyolabCookie(input: string): CookieCheck {
  const parsed = parseCookieInput(input);
  const hasAccount =
    (parsed.cookie_token_v2 && parsed.account_id_v2) ||
    (parsed.cookie_token && parsed.account_id);
  const hasLtoken =
    (parsed.ltoken_v2 && parsed.ltuid_v2) || (parsed.ltoken && parsed.ltuid);
  const missing = [
    !hasAccount && '`cookie_token_v2` / `account_id_v2`',
    !hasLtoken && '`ltoken_v2` / `ltuid_v2`',
  ].filter(Boolean);
  if (missing.length)
    return {
      ok: false,
      reason: `Thiếu ${missing.join(' và ')}. Hãy đăng nhập hoyolab.com rồi copy lại toàn bộ cookie (xem \`/hoyolab guide\`).`,
    };
  const cookie = HOYOLAB_COOKIE_KEYS.filter((k) => parsed[k])
    .map((k) => `${k}=${parsed[k]}`)
    .join('; ');
  return {
    ok: true,
    cookie,
  };
}

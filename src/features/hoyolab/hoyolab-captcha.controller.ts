import { Body, Controller, Get, Param, Post, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import { randomBytes } from 'crypto';
import { AppCacheService } from '../../shared/cache';
import type { IAigisChallenge } from './hoyolab-auth.service';

export const CAPTCHA_TTL_MS = 10 * 60 * 1000;
export const captchaKey = (token: string) => `hoyolab-captcha:${token}`;
export const captchaResultKey = (token: string) =>
  `hoyolab-captcha:${token}:result`;

export interface ICaptchaChallenge {
  userId: string;
  aigis: IAigisChallenge;
}

/**
 * Public base URL the captcha link points to: HOYOLAB_PUBLIC_URL, then
 * ADMIN_DASHBOARD_URL, then the first host Northflank injects in NF_HOSTS.
 */
export function captchaBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = (env.HOYOLAB_PUBLIC_URL || env.ADMIN_DASHBOARD_URL || '')
    .trim()
    .replace(/\/+$/, '');
  if (explicit) return explicit;
  const host = env.NF_HOSTS?.split(',')
    .map((h) => h.trim())
    .find(Boolean);
  return host ? `https://${host}` : '';
}

const PAGE = (
  challenge: IAigisChallenge,
  token: string,
  nonce: string,
) => `<!DOCTYPE html>
<html lang="vi"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>HoYoLAB captcha</title>
<style>
body{font-family:system-ui,sans-serif;background:#1e1f22;color:#dbdee1;display:flex;
min-height:100vh;align-items:center;justify-content:center;margin:0}
main{max-width:420px;padding:24px;text-align:center}
#box{margin:24px auto;min-height:60px;display:flex;justify-content:center}
.ok{color:#57f287}.err{color:#ed4245}
</style></head><body><main>
<h2>Xác minh đăng nhập HoYoLAB</h2>
<p id="msg">Giải captcha bên dưới để bot đăng nhập tiếp.</p>
<div id="box"></div>
</main>
<script nonce="${nonce}">
const C = ${JSON.stringify(challenge).replace(/</g, '\\u003c')};
const TOKEN = ${JSON.stringify(token)};
const msg = document.getElementById('msg');
function done(result) {
  msg.textContent = 'Đang gửi kết quả…';
  fetch(location.pathname, {method:'POST',headers:{'Content-Type':'application/json'},
    body: JSON.stringify(result)})
    .then(r => { if (!r.ok) throw 0;
      msg.className='ok';
      msg.textContent='✅ Xong! Quay lại Discord và bấm "Tôi đã giải xong".'; })
    .catch(() => { msg.className='err'; msg.textContent='❌ Gửi thất bại, thử lại /hoyolab login.'; });
}
function fail(e) { msg.className='err'; msg.textContent='❌ Không tải được captcha: ' + (e && e.msg || e || ''); }
function load(src, cb) { const s=document.createElement('script'); s.src=src; s.onload=cb; s.onerror=()=>fail('script'); document.head.appendChild(s); }
const d = C.data || {};
if (d.captcha_id || d.use_v4) {
  load('https://static.geetest.com/v4/gt4.js', () => {
    initGeetest4({captchaId: d.captcha_id || d.gt, riskType: d.risk_type, product: 'float', language: 'vi', protocol: 'https://',
      userInfo: JSON.stringify({session_id: C.session_id})}, (c) => {
      c.appendTo('#box');
      c.onSuccess(() => done(Object.assign({captcha_id: d.captcha_id || d.gt}, c.getValidate())));
      c.onError(fail);
    });
  });
} else {
  load('https://static.geetest.com/static/js/gt.0.5.0.js', () => {
    initGeetest({gt: d.gt, challenge: d.challenge, offline: !d.success, new_captcha: d.new_captcha,
      product: 'float', lang: 'vi', api_server: 'api-na.geetest.com', https: true}, (c) => {
      c.appendTo('#box');
      c.onSuccess(() => done(c.getValidate()));
      c.onError(fail);
    });
  });
}
</script></body></html>`;

/**
 * Hosts the Geetest challenge HoYoverse returns on app login (-3101), so the
 * user solves it in their own browser. Links are random, single-use, 10 min.
 */
@ApiExcludeController()
@Controller('hoyolab-captcha')
export class HoyolabCaptchaController {
  constructor(private readonly cache: AppCacheService) {}

  @Get(':token')
  async page(@Param('token') token: string, @Res() res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex');
    const c = await this.cache.get<ICaptchaChallenge>(captchaKey(token));
    if (!c)
      return res
        .status(404)
        .type('text/plain; charset=utf-8')
        .send('Link đã hết hạn, chạy lại /hoyolab login.');
    // helmet's default CSP blocks inline scripts and Geetest's CDN.
    const nonce = randomBytes(16).toString('base64');
    const gt =
      'https://*.geetest.com https://*.geevisit.com https://*.gsensebot.com';
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        `script-src 'nonce-${nonce}' ${gt}`,
        `style-src 'unsafe-inline' ${gt}`,
        `img-src data: ${gt}`,
        `connect-src 'self' ${gt}`,
        `frame-src ${gt}`,
        `font-src data: ${gt}`,
        "object-src 'none'",
        "base-uri 'none'",
      ].join(';'),
    );
    return res.type('html').send(PAGE(c.aigis, token, nonce));
  }

  @Post(':token')
  async submit(
    @Param('token') token: string,
    @Body() body: Record<string, unknown>,
    @Res() res: Response,
  ) {
    const c = await this.cache.get<ICaptchaChallenge>(captchaKey(token));
    if (!c || !body || typeof body !== 'object')
      return res.status(404).json({ ok: false });
    // Keep only Geetest's string fields (v3 geetest_*, v4 lot_number/…).
    const result: Record<string, string> = {};
    for (const [k, v] of Object.entries(body))
      if (typeof v === 'string' && /^[a-z_]{1,40}$/.test(k) && v.length < 4096)
        result[k] = v;
    await this.cache.set(captchaResultKey(token), result, CAPTCHA_TTL_MS);
    return res.json({ ok: true });
  }
}

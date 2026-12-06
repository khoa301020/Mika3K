import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AdminAuthService,
  COOKIE,
  parseCookies,
  SESSION_TTL_MS,
  STEP_TTL_MS,
} from './admin-auth.service';
import { AdminPreviewService, SendRequest } from './admin-preview.service';
import type { PreviewInput } from './admin-preview.types';

const PUBLIC_DIR = join(__dirname, 'public');
const COOKIE_PATH = '/api/admin';

/** Read once, on first use. */
const files = new Map<string, string>();
function asset(name: string): string {
  let body = files.get(name);
  if (body === undefined) {
    body = readFileSync(join(PUBLIC_DIR, name), 'utf8');
    files.set(name, body);
  }
  return body;
}

@ApiExcludeController()
@Controller('admin')
export class AdminPreviewController {
  constructor(
    private readonly auth: AdminAuthService,
    private readonly preview: AdminPreviewService,
  ) {}

  // ─── Page ────────────────────────────────────────────────────

  @Get()
  page(@Req() req: Request, @Res() res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex');
    res.type('html').send(asset('index.html'));
  }

  @Get('app.js')
  script(@Res() res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    res.type('application/javascript').send(asset('app.js'));
  }

  /** Which step the visitor is at; the page shows the matching screen. */
  @Get('auth/status')
  status(@Req() req: Request) {
    const cookies = parseCookies(req.headers.cookie);
    const session = this.auth.verify(cookies[COOKIE.session], 'session');
    if (session) return { step: 'ready', csrf: session.csrf };
    if (this.auth.verify(cookies[COOKIE.pending], 'pending')) {
      return { step: 'token' };
    }
    return { step: 'login' };
  }

  // ─── Step 1: Discord OAuth, owner only ───────────────────────

  @Get('auth/login')
  login(@Req() req: Request, @Res() res: Response) {
    const { state, cookie } = this.auth.newState();
    // Lax: the callback is a top-level navigation coming from discord.com.
    this.setCookie(req, res, COOKIE.state, cookie, STEP_TTL_MS, 'lax');
    res.redirect(this.auth.oauthUrl(state));
  }

  @Get('auth/callback')
  async callback(
    @Req() req: Request,
    @Res() res: Response,
    @Query('code') code?: string,
    @Query('state') state?: string,
  ) {
    const cookies = parseCookies(req.headers.cookie);
    const expected = this.auth.verify(cookies[COOKIE.state], 'state');
    this.clearCookie(req, res, COOKIE.state);
    if (!code || !state || !expected || expected.v !== state) {
      this.auth.warn('OAuth callback with a bad or missing state');
      return res.redirect(`${COOKIE_PATH}?e=state`);
    }
    let userId: string;
    try {
      userId = await this.auth.discordUserId(code);
    } catch {
      return res.redirect(`${COOKIE_PATH}?e=oauth`);
    }
    if (!this.auth.isOwner(userId)) {
      this.auth.warn(`Login refused for Discord user ${userId}`);
      return res.redirect(`${COOKIE_PATH}?e=owner`);
    }
    this.setCookie(
      req,
      res,
      COOKIE.pending,
      this.auth.pendingCookie(userId),
      STEP_TTL_MS,
      'lax',
    );
    return res.redirect(COOKIE_PATH);
  }

  // ─── Step 2: dashboard token ─────────────────────────────────

  @Post('auth/token')
  @HttpCode(200)
  token(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: Record<string, unknown>,
  ) {
    const cookies = parseCookies(req.headers.cookie);
    const pending = this.auth.verify(cookies[COOKIE.pending], 'pending');
    if (!pending) throw new UnauthorizedException('Log in with Discord first.');
    if (this.auth.tokenAttempts.retryAfter('token') > 0) {
      throw new ForbiddenException('Too many wrong tokens, wait 15 minutes.');
    }
    if (!this.auth.checkToken(body?.token)) {
      this.auth.tokenAttempts.take('token');
      this.auth.warn('Wrong dashboard token');
      throw new UnauthorizedException('Wrong token.');
    }
    const { cookie, csrf } = this.auth.newSession(pending.v);
    this.clearCookie(req, res, COOKIE.pending);
    this.setCookie(req, res, COOKIE.session, cookie, SESSION_TTL_MS, 'strict');
    return { csrf };
  }

  @Post('auth/logout')
  @HttpCode(200)
  logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.clearCookie(req, res, COOKIE.session);
    this.clearCookie(req, res, COOKIE.pending);
    return { ok: true };
  }

  // ─── API (session + CSRF header) ─────────────────────────────

  @Get('api/info')
  info(@Req() req: Request) {
    this.session(req, false);
    return this.preview.info();
  }

  @Post('api/seed')
  @HttpCode(200)
  seed(@Req() req: Request, @Body() body: Record<string, unknown>) {
    this.session(req);
    return this.preview.seed(
      String(body?.scenario),
      body?.input as PreviewInput,
    );
  }

  @Post('api/render')
  @HttpCode(200)
  render(@Req() req: Request, @Body() body: Record<string, unknown>) {
    this.session(req);
    return this.preview.render(
      String(body?.scenario),
      (body?.input ?? {}) as PreviewInput,
    );
  }

  @Post('api/send')
  @HttpCode(200)
  send(@Req() req: Request, @Body() body: Record<string, unknown>) {
    const owner = this.session(req);
    return this.preview.send(
      {
        scenario: String(body?.scenario),
        input: (body?.input ?? {}) as PreviewInput,
        platforms: Array.isArray(body?.platforms)
          ? (body.platforms as SendRequest['platforms'])
          : [],
        confirm: typeof body?.confirm === 'string' ? body.confirm : undefined,
      },
      owner,
    );
  }

  /** Owner id of a valid session; POSTs must also echo its CSRF token. */
  private session(req: Request, csrf = true): string {
    const cookies = parseCookies(req.headers.cookie);
    const s = this.auth.verify(cookies[COOKIE.session], 'session');
    if (!s) throw new UnauthorizedException('Session expired.');
    if (csrf && req.headers['x-csrf-token'] !== s.csrf) {
      throw new ForbiddenException('Bad CSRF token.');
    }
    return s.v;
  }

  private setCookie(
    req: Request,
    res: Response,
    name: string,
    value: string,
    maxAge: number,
    sameSite: 'lax' | 'strict',
  ) {
    res.cookie(name, value, {
      httpOnly: true,
      secure: isHttps(req),
      sameSite,
      path: COOKIE_PATH,
      maxAge,
    });
  }

  private clearCookie(req: Request, res: Response, name: string) {
    res.clearCookie(name, { path: COOKIE_PATH, secure: isHttps(req) });
  }
}

function isHttps(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0];
  return req.secure || proto.trim() === 'https';
}

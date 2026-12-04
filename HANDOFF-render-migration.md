# Handoff: Railway → Render migration

_Last updated: 2026-12-04. Branch: `chore/render-migration` (pushed, not yet merged)._

Read this first if you are picking up the Render migration on a new machine or in a new Claude Code session. It records what was done, where things stand, and what is left. **No secrets are in this file.** Get secret values from the Render dashboard (env group `Mika3K`) or from the owner's local `.env`.

---

## 1. Status at a glance

| Item | State |
|---|---|
| Railway | **Deleted** by owner. Nothing runs there anymore. |
| Render service | `mika3k-bot`, id `srv-dc945n59el5s73aiqea0`, **live** at https://mika3k-bot.onrender.com |
| Bot identity on Render | Production bot **Mika3K** (logged in OK, slash + text commands working) |
| Deployed commit | `bd67024` from branch `chore/render-migration` |
| Plan / region | Free (0.1 CPU, 512 MB) / Singapore, Docker runtime |
| `main` branch | **Untouched.** All work is on `chore/render-migration`. |
| PR | Not opened yet |

Dashboard: https://dashboard.render.com/web/srv-dc945n59el5s73aiqea0

---

## 2. Remaining TODO (in order)

1. **Open a PR** `chore/render-migration` → `main`, review, merge.
   - The branch is 9 commits ahead of `origin/main` (see §5). `origin/main` already contains a merged Fly.io PR that added `fly.toml`; it was left untouched.
2. **Point the Render service at `main`** after merging (Dashboard → Settings → Branch). `render.yaml` already says `branch: main`.
3. **Keep-alive starts only after merge.** `.github/workflows/render-keepalive.yml` pings `/api/health/live` every 10 min, but GitHub runs scheduled workflows only from the default branch. Until merged, the free instance spins down after 15 min idle and the bot goes offline.
4. **nhentai:** fixed on branch `fix/nhentai-api-v2` (move to API v2, no FlareSolverr needed). After it ships, delete `FLARESOLVERR_ENDPOINT`, `NHENTAI_COOKIE`, `NHENTAI_USER_AGENT`, `NHENTAI_ORIGIN_API`, `NHENTAI_USE_ORIGIN` and `NHENTAI_MAX_ID` from env group `Mika3K`; optionally add `NHENTAI_API_KEY` for higher rate limits.
5. **`DISCORD_CALLBACK_URL`** still points at the old Railway domain. Set it to `https://mika3k-bot.onrender.com/api/auth/discord/callback` in env group `Mika3K` **and** add it to OAuth2 redirects in the Discord Developer Portal.
6. **Optional**: delete `render-prod.env` from the old machine's scratchpad (`/tmp/claude-1000/s/994712640789/scratchpad/render-prod.env`). It holds production secrets in plain text. Not relevant to a new machine.
7. **Untracked file** `legacy/package-lock.json` appeared after `package-lock.json` was un-ignored. It was deliberately not committed; decide whether to commit or ignore it.

---

## 3. How Render is set up

### Service
- Created with the Render CLI (`render services create`), **not** from the Blueprint, so `render.yaml` is documentation/validation only. The CLI (v2.41) can validate Blueprints but cannot create them or edit env vars.
- Docker runtime from `./Dockerfile`, health check path `/api/health/live` (public liveness probe; the rest of `/api/health` needs a JWT). The live service was created with `/api/docs`: change it in Dashboard → Settings → Health Check Path once the endpoint is deployed.
- Auto-deploy on push to the configured branch.

### Environment
- Env vars live in **environment groups**, created by the owner in the dashboard:
  - `Mika3K`: production (prod bot token, prod Mongo, etc.). **Linked to the service.**
  - `Mika3KTest`: the test bot (`MikaTest#4683`). Swap the linked group to switch bots.
- The service's own env vars were deleted. They take precedence over a linked group, which is why the test bot kept logging in at first.
- Notable values: `BOT_ENV=production`, `BOT_PREFIX=$`, `BA_SYNC_ON_STARTUP=false`, `NODE_OPTIONS=--max-old-space-size=256`. `PORT` is set by Render (10000); don't set it.
- Variables the code no longer reads were dropped: `MAL_CLIENT_SECRET`, `MAL_CALLBACK_URL`, `PIXIV_*` (4).
- Railway's `${{shared.BOT_ENV}}` reference syntax doesn't work on Render; it was replaced with the literal `production`.
- Watch for literal quotes in imported values (`"$"` vs `$`). The dashboard's "Add from .env" import was fine this time, but check if something misbehaves.

### Render CLI quick reference
```bash
# install (owner ran this manually; auto mode blocks curl|sh for Claude)
curl -fsSL https://raw.githubusercontent.com/render-oss/cli/refs/heads/main/bin/install.sh | sh
# Windows: winget install Render.CLI (then open a new shell so PATH picks it up)
render login                     # browser auth, run by the human
render workspace set             # workspace "Beast666"
render blueprints validate       # validates ./render.yaml
render services -o json --confirm
render deploys list srv-dc945n59el5s73aiqea0 -o json --confirm
render logs -r srv-dc945n59el5s73aiqea0 --type app --limit 50 -o text --confirm
```
Use `-o json --confirm` (or `-o text`) for non-interactive use.
`render services update <id> --branch main` and `--health-check-path /api/health/live` change those settings without the dashboard.

---

## 4. Problems found and how they were fixed

### 4.1 Port scan timeout on first deploy (root cause of the failed first deploy)
- **Symptom:** `==> No open HTTP ports detected on 0.0.0.0` and then a port scan timeout. The app printed nothing because `main.ts` uses `bufferLogs: true`.
- **Cause:** `BaService.onModuleInit` awaited a full SchaleDB sync (thousands of concurrent `findOneAndUpdate` calls) before `app.listen()`. Even when moved to the background, it starved the event loop so the Discord gateway handshake (`client.login`, awaited inside `app.listen()` via Necord's `onApplicationBootstrap`) never finished.
- **Fix** (`src/features/blue-archive/ba.service.ts`):
  - The sync starts only after `Events.ClientReady`.
  - Collections sync sequentially.
  - Upserts use chunked `bulkWrite` (500 per chunk, `setImmediate` yield between chunks).
  - The raids payload is fetched once instead of 5×.
  - New env flag `BA_SYNC_ON_STARTUP` (default `true`; `false` on Render). `ba.cron.ts` still syncs on schedule.
- **Open question:** in a local test the full startup sync didn't log completion within 4 min. It may just be slow, or something may hang. Not investigated further because it's disabled on Render.

### 4.2 Free-tier hardening (commit `53c8032`, done by a subagent and reviewed)
- Crons guarded against overlapping runs: `ba.cron.ts`, `syosetu.cron.ts`, `hoyolab.cron.ts`, and per-provider in `delivery-tracker.cron.ts`.
- discord.js caches bounded in `src/core/bot/bot.module.ts`: `MessageManager: 50`, `PresenceManager: 0`, message sweeper.
- `main.ts`: logs `unhandledRejection`; on `uncaughtException` it logs and **exits** so Render restarts a clean container; `enableShutdownHooks()`.
- Dockerfile: `npm ci` from the lockfile, no global npm upgrade, `NODE_ENV=production`, runs as `USER node`, plus `.dockerignore`. `package-lock.json` is now tracked (it used to be gitignored).
- Idle memory: ~77 MB heap, ~315 MB RSS. That's close to the 512 MB limit.

### 4.3 `EACCES: permission denied, open '/app/debug.log'`
- The logger writes `debug.log` into the working directory, and the non-root user couldn't write to `/app`. Fixed with `RUN chown node:node /app` before `USER node` (commit `aae99ac`).

### 4.4 Text commands "not working" on the prod bot
- Not a Render issue. The NestJS rewrite had commented out the legacy short aliases (`$ce` etc.) because Necord lacked alias support.
- Fixed by upgrading Necord to **6.14.0**, which supports `aliases` natively in `@TextCommand`, and restoring 19 legacy aliases (commit `17d0c00`):
  `ce/curr, nh, nhs, nhrd, nha, bant, createquote, getquote, dq, eq, lq, mq, plq, prq, info/userinfo, jkp, m, p, sn`.
- **Why not Necord 7.1.1:** it is ESM-only and imports `@nestjs/common/constants` without an extension, which only resolves with **NestJS 12**, also ESM-only. Adopting it means converting the whole app to ESM (`"type": "module"`, `.js` import extensions, Jest config). It was tried and rejected. If attempted later, the discord.js typings also split (`index.d.mts` vs `index.d.ts`); a `tsconfig` `paths` entry pinning `discord.js` to `typings/index.d.ts` fixed the types.

### 4.5 Pre-push hook
- A global hook at `~/.codex/git-hooks/pre-push` (via `core.hooksPath`) runs `npm run lint` (**with `--fix`**, so it rewrites files), `test` and `build`.
- `npm test` uses `jest --passWithNoTests` because there are no spec files.
- Bypass: `ECC_SKIP_PREPUSH=1`. Don't use it casually.

---

## 5. Commits on the branch (oldest → newest)

| Commit | What |
|---|---|
| `9c473b4` | `render.yaml`, keep-alive workflow, remove `railway.json`, update refs |
| `16fb4c6` | fix 9 pre-existing lint errors (`_`-prefixed unused args allowed) |
| `c695adf` | `jest --passWithNoTests` |
| `9af3c47` | SchaleDB sync no longer blocks startup; `BA_SYNC_ON_STARTUP` |
| `53c8032` | free-tier hardening (crons, caches, process handlers, Dockerfile) |
| `aae99ac` | `/app` writable by `node` user |
| `93f60af` | deps updated within semver ranges; necord 6.14 |
| `17d0c00` | restore legacy text-command aliases |
| `bd67024` | prettier/eslint autofix only (56 files, no behavior change) |

---

## 6. Not done / ideas for later

- **Major upgrades** deferred: NestJS 12 + Necord 7 (needs an ESM migration), TypeScript 7, ESLint 10, quickchart-js 4.
- Idle RSS (~315 MB) is close to 512 MB. Options: lazy-load Swagger, `--max-semi-space-size`, cap member/user caches (check that no command depends on them first).
- Make `BA_SYNC_ON_STARTUP=false` the code default; investigate why the full sync is so slow.
- `render.yaml` and `fly.toml` both exist. Pick one platform's config to keep once the migration is settled.
- Replace `console.error` in the process handlers with the Nest `AppLoggerService`.
- **nhentai API v2** (branch `fix/nhentai-api-v2`): v1 (`/api/gallery`, `/api/galleries/search`) is retired and answers 403 "Use new API". v2 (`/api/v2/galleries/{id}`, `/api/v2/search`, `/api/v2/galleries/random`, `/api/v2/tags/ids`, `/api/v2/cdn`) works from datacenter IPs with no Cloudflare challenge. Anonymous rate limits per IP: gallery 20/min, search 10/min, tags 15/min; an API key (`Authorization: Key <key>`) raises them.
- **Host Byparr/FlareSolverr off Render** (backlog, no longer needed for nhentai): FlareSolverr runs a Chromium browser, which doesn't fit Render free (512 MB, 0.1 CPU, already ~315 MB RSS). Options: Byparr (same API, drop-in) on an Oracle Cloud free ARM VM, or a home machine behind Cloudflare Tunnel; then point `FLARESOLVERR_ENDPOINT` at it.
- **Remove the `cf_clearance`/`user_agent` cache mechanism** (decided, scheduled for removal): the cookie is tied to the IP that solved the challenge, so values harvested elsewhere don't work on Render. Remove the cache reads in `nhentai.service.ts` and, if nothing else uses it, `POST /api/system/webhook/cache`.

---

## 7. Starting a new session on another computer

```bash
git clone git@github.com:khoa301020/Mika3K.git && cd Mika3K
git switch chore/render-migration
npm ci
# create .env locally (not in git): copy from the owner's machine or from the Render env group
npm run build && npm run start:prod   # local run uses the .env bot
```
Then install the Render CLI and run `render login` + `render workspace set` (a human must do the browser login).

Suggested first prompt for Claude Code:
> Read `HANDOFF-render-migration.md` and continue the Render migration from the "Remaining TODO" list.

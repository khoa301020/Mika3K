# Discord stack upgrade plan (Discord API · discord.js · Necord · NestJS)

Research date: **2026-12-04**. Scope: research and planning only. No application code or dependencies were changed.

Legend: ✅ verified from a primary source (linked) · 🔎 verified locally against installed packages (`node_modules`, `npm view`) · ⚠️ **unverified** (could not confirm from a primary source in this pass).

---

## 0. Where we are today

| Item | Declared | Actually installed (lockfile) | Latest |
|---|---|---|---|
| discord.js | `^14.25.1` | **14.28.1** 🔎 (`package-lock.json:5977`) | 14.28.1 stable (2026-11-03); v15 only on `dev` tag (`15.0.0-dev.*`) 🔎 [npm](https://www.npmjs.com/package/discord.js?activeTab=versions) |
| @discordjs/builders | (transitive) | 1.15.0 🔎 | 1.15.0; 2.0.0 is dev-only 🔎 |
| necord | `^6.14.0` | 6.14.0 🔎 | **7.1.1** (2026-10-28) 🔎 [npm](https://www.npmjs.com/package/necord?activeTab=versions) |
| @nestjs/core | `^11.0.1` | 11.x | **12.6.x** (`latest`); 11 is now the `legacy` tag 🔎 |
| discord-api-types | — | **two copies**: 0.37.120 at top level (Necord peer `^0.37.99`) and 0.38.62 nested under discord.js 🔎 | 0.38.62 |
| Node (Docker) | `node:lts-alpine` (floating) — `Dockerfile:2`, `Dockerfile:15` | whatever `lts` points at on build day ⚠️ (Node 24 or 26 by Dec 2026; not checked) | — |
| Discord API | discord.js 14 uses API **v10** | — | v10 is current; no v11 announced ✅ [reference](https://docs.discord.com/developers/reference) |

`npm view` results used above (run 2026-12-04): `discord.js` dist-tags `latest: 14.28.1`, `dev: 15.0.0-dev.1796299384…`; `necord@7.1.1` has `"type": "module"`, engines `node ^20.19.0 || >=22.13.0`, peer `discord.js ^14.0.1`, peer `@nestjs/core ^10.2.0 || ^11.0.0 || ^12.0.0`; `@nestjs/core@12.6.3` has `"type": "module"`, engines `node >= 20`; `discord.js@dev` engines `node >=24.17.0`.

Key takeaway: we are already on the newest stable discord.js. Everything new in Discord (components v2, modal labels and file upload, contexts, polls, snapshots…) is **usable today without any dependency bump**. Only the framework moves (NestJS 12 / Necord 7) and discord.js v15 need upgrades.

---

## 1. Research findings

### 1.1 Discord API (v10)

Sources: [change log](https://docs.discord.com/developers/change-log) ✅, [API reference / versioning](https://docs.discord.com/developers/reference) ✅, [components reference](https://docs.discord.com/developers/components/reference) ✅. Entries before ~June 2026 come from a summarised read of the changelog page, not a verbatim read, so they are marked ✅ only where the components reference or the local typings confirm them.

- **Versioning**: v10 and v9 are "Available"; v8/v7/v6 deprecated; v5–v3 discontinued. No v11 is mentioned. ✅ [reference](https://docs.discord.com/developers/reference)
- **Components v2** (`IS_COMPONENTS_V2`, flag `1 << 15`): Section (9), Text Display (10), Thumbnail (11), Media Gallery (12), File (13), Separator (14), Container (17). Once a message is sent with the flag it cannot be removed; `content` and `embeds` stop working on that message; polls and stickers are disabled; max **40 components** per message; text-display content shares a 4000-char budget. ✅ [components reference](https://docs.discord.com/developers/components/reference). discord.js 14.28 exposes `MessageFlags.IsComponentsV2` 🔎 and builders 1.15 ship `ContainerBuilder`, `SectionBuilder` etc. 🔎
- **Modals**: Label (18) is now the recommended wrapper; **"Action Row with Text Inputs in modals are now deprecated"** ✅ [components reference](https://docs.discord.com/developers/components/reference). Also in modals: String/User/Role/Mentionable/Channel selects and Text Display (2025-09-10), File Upload (19, 2025-10-15), Radio Group (21), Checkbox Group (22), Checkbox (23) (2026-02-12). ✅ (type table verbatim; dates from summarised changelog). Builders: `LabelBuilder`, `FileUploadBuilder` in builders 1.15 🔎; checkbox/radio builders added in builders 1.14.0 ✅ [releases](https://github.com/discordjs/discord.js/releases?page=2).
- **File types filter** for File Upload components and `ATTACHMENT` options (2026-08-05); same entry makes channel `application_id` nullable (slightly breaking). ✅ [change log](https://docs.discord.com/developers/change-log)
- **Default upload limit 10 MiB → 20 MiB** (2026-09-03). ✅ [change log](https://docs.discord.com/developers/change-log)
- **Slash commands**: multiline string options and fuzzy autocomplete (2026-09-11) ✅; context-menu limit raised from 5 to 15 per type (2026-03-03, summarised) ✅.
- **Channel obfuscation** live for all bots on **2026-11-16**: channels the bot can't view are named `___hidden___` with flag `CHANNEL_OBFUSCATED (1 << 17)`, and are omitted from `GET /guilds/{id}/channels`. ✅ [change log](https://docs.discord.com/developers/change-log)
- **Privileged intents**: review threshold is now **10,000 users** (was 100 servers), with annual re-application (2026-06-10). ✅ [change log](https://docs.discord.com/developers/change-log). We use two privileged intents: `GuildMembers` and `MessageContent` (`src/core/bot/bot.module.ts:15`, `:20`).
- **Forwarding** a message requires content-read access; error 160014 otherwise (2026-04-14, summarised) ✅. Forwarded messages carry `message_snapshots` (`Message#messageSnapshots` in 14.28 🔎).
- **Pins**: paginated pin endpoints; old pin endpoints deprecated (2025-06-25, summarised) ✅. `PIN_MESSAGES` split from `MANAGE_MESSAGES` (back-compat ended 2026-01-12) ✅.
- **Role colors**: `color` deprecated in favour of `colors` (gradient roles), 2025-07-02 (summarised) ✅.
- **Voice**: non-E2EE voice deprecated; DAVE required from 2026-03-01 (summarised) ✅. `@discordjs/voice` 0.19.1 always installs `davey` ✅ [releases](https://github.com/discordjs/discord.js/releases?page=2). We don't use voice.
- **Guild member requests** rate-limited (2025-08-14, full rollout 2025-10-01, summarised) ✅.
- **Get Current User Guilds** needs a `shard` param for large sharded bots (2026-09-15) ✅. We are unsharded.
- **USER_JOIN system message** gains `actor` (2026-11-30); audio link previews (2026-11-23); component embeds for link previews (2026-10-05) ✅.
- **Interaction contexts / user-installable apps**: `contexts` and `integrationTypes` on commands; `dmPermission` deprecated "Use contexts instead". 🔎 (discord.js 14.28 typings: `ApplicationCommand.contexts`, `integrationTypes`, `@deprecated Use ApplicationCommand.contexts`). The Discord changelog entry itself was outside the part of the page read ⚠️.
- **Polls, entitlements/monetization, soundboard, application emojis, primary entry-point (Activity) commands, primary guild (guild tags)**: present in discord.js 14.28 typings (`Poll`, `Entitlement`, `SoundboardSound`, `ApplicationEmoji`, `PrimaryEntryPointCommandInteraction`, `User#primaryGuild`) 🔎. Their Discord changelog entries were not re-read in this pass ⚠️.
- **Discriminators**: migrated users have `discriminator "0"` (the `#0` artefact). Still a field in discord.js typings (`User#discriminator`, `User#tag` getter) 🔎. Discord-side removal date ⚠️ not confirmed in this pass.

### 1.2 discord.js

- **v14 latest = 14.28.1** (2026-11-03). Since our declared 14.25.1: ✅ [releases](https://github.com/discordjs/discord.js/releases)
  - 14.26.0: modal radio group and checkbox components.
  - 14.26.5: spoiler attachments detected via flag.
  - 14.27.0: voice messages, `RoleManager#fetchMemberCounts`, `voiceServerUpdate`, `GuildMember` collectibles, `ClientApplication#fetchActivityInstance`; fixes for `clientReady` naming (`ready` is deprecated).
  - 14.28.0: invite target users and roles, `file types` for File Upload, `BaseChannel#permissions` / `appPermissions`. 14.28.1 scopes resolved permissions to the interaction.
  - Note: `packages/discord.js/CHANGELOG.md` on `main` is stale (stops at 14.16.3). Use the GitHub Releases page.
- **Deprecated in 14.x and still accepted** 🔎 (installed typings): `fetchReply` ("Use `withResponse` instead"), `dmPermission`, `isSelectMenu`/`SelectMenuInteraction`, the `ready` event (Necord 6.11.1 already moved to `clientReady` ✅ [necord releases](https://github.com/necordjs/necord/releases)).
- **v15 status: pre-release.** The guide says "Version 15 is in a pre-release state" and advises testing before production. ✅ [v15 guide](https://raw.githubusercontent.com/discordjs/discord.js/main/apps/guide/content/docs/v15/index.mdx). No 15.x on npm `latest` 🔎.
  - **Node ≥ 24.17.0** ✅ [discord.js main docs](https://discord.js.org/docs/packages/discord.js/main) 🔎 (`npm view discord.js@dev engines`).
  - **ESM**: `package.json` on `main` has `"type": "module"`, and `exports` has no `require` condition ✅ [package.json](https://raw.githubusercontent.com/discordjs/discord.js/main/packages/discord.js/package.json). Whether it loads from CommonJS through Node's `require(esm)` is ⚠️ untested.
  - Breaking changes from the v15 guide that matter to us ✅ [v15 guide](https://raw.githubusercontent.com/discordjs/discord.js/main/apps/guide/content/docs/v15/index.mdx):
    - `ephemeral` reply option removed (use `flags: MessageFlags.Ephemeral`).
    - `fetchReply` removed (use `withResponse: true` → `response.resource.message`); `InteractionResponse` class removed.
    - `dmPermission` / `setDMPermission()` removed (use contexts).
    - `client.on('ready')` removed; `Events.ClientReady === 'clientReady'`.
    - `WebSocketManager#ping` replaced by `Client#ping`; `ClientOptions.shards/shardCount` → `ws.*`.
    - `CommandInteractionOptionResolver#getFocused()` loses its parameter.
    - `Formatters` class removed; `Emoji#url` removed; `Message#interaction` removed (use `interactionMetadata`).
    - `SelectMenuBuilder`/`SelectMenuInteraction` removed (use `StringSelect*`); `isAnySelectMenu()` removed.
    - `BaseClient`/`Collector` extend `AsyncEventEmitter` instead of `EventEmitter`.
    - `RoleManager#fetch` / `ThreadChannel#fetchOwner` throw instead of returning `null`; `bulkDelete` returns only IDs; `deleteMessageDays` → `deleteMessageSeconds`.
  - Not mentioned in the guide ⚠️: `User#tag`/`discriminator`, embed builder changes, Collection/BitField changes. Dependencies move to `@discordjs/ws 3`, `@discordjs/rest 3`, `undici ^8`, `@sapphire/snowflake 4` 🔎. Memory/CPU impact of the new WS stack ⚠️ unmeasured.

### 1.3 Necord

- **7.1.1 is latest** (2026-10-28). ✅ [releases](https://github.com/necordjs/necord/releases) / [CHANGELOG](https://github.com/necordjs/necord/blob/master/CHANGELOG.md)
  - 7.0.0 (2026-09-01): the only breaking change listed is "Necord is now distributed as ESM." (build moved to ESM, vitest, oxlint).
  - 7.1.0: user primary-guild add/remove events; fix for update events firing on unrelated changes. 7.1.1: empty changelog entry, published one minute after 7.1.0 ⚠️ content unknown, and there is no upstream source to settle it (accepted as unknowable).
  - 6.14.0: text-command `aliases` (we rely on this). 6.13.0: TypeScript 6. 6.12.0: scoped custom listeners. 6.11.1: `ready` → `clientReady`.
- **No release adds components-v2 decorators, modal label decorators, polls, entitlements or contexts.** Necord passes command metadata straight through: `RootCommandMeta = { guilds?: Snowflake[] } & ChatInputApplicationCommandData` 🔎 (`necord/dist/commands/slash-commands/slash-command.discovery.d.ts:4`). So `contexts` / `integrationTypes` already work in `@SlashCommand(...)` on 6.14 🔎, and components v2 need no Necord support because they are discord.js payloads. Interactions from v2 buttons and selects still route through `@Button` / `@StringSelect`. Modal fields wrapped in a Label: whether `@Fields`/`ModalContext` read them on 6.14 is ⚠️ untested; `interaction.fields.getTextInputValue()` in discord.js 14.26+ should work.
- **discord.js v15**: Necord 7.1.1 still declares `peer discord.js ^14.0.1` 🔎. Necord has **no v15 support yet** ⚠️ (no release or doc mentions it).
- **Nest 12 requirement**: npm peer range says `^10 || ^11 || ^12`, but the earlier in-repo attempt (HANDOFF §4.4) found Necord 7 imports `@nestjs/common/constants` without an extension, which only resolves under Nest 12's ESM exports. Treat **Necord 7 ⇒ NestJS 12** as the working constraint (empirical, from the handoff).
- Docs: "Node.js 18.0.0 or newer is required" ✅ [necord.org/introduction](https://necord.org/introduction), which is stale next to the `engines` field (`^20.19.0 || >=22.13.0`) 🔎. No migration page (404).

### 1.4 NestJS 12 (needed for Necord 7)

✅ [migration guide](https://docs.nestjs.com/migration-guide):
- "All core Nest packages now ship as ESM." **CommonJS apps can keep working through `require(esm)`**, which is unflagged from Node 20.19 / 22.12. Moving the app itself to ESM is "entirely optional and **not** part of upgrading to v12."
- Runtime Node: 20.19+ or 22.12+. CLI/schematics: Node 22.22.3+, 24.15+ or 26+. `@nestjs/schematics` 12 needs **TypeScript 6** as a peer.
- **Jest can load ESM-only v12 packages only on Node ≥ 24.9** (else `ERR_REQUIRE_ASYNC_MODULE`); Vitest is suggested.
- Other: `@Optional()` no longer inherited by redeclared constructors; lifecycle hook ordering changed; `@nestjs/config` Joi needs v18+ (we have `joi ^18.0.2` ✔); webpack deprecated for Rspack. Express 5 status ⚠️ not stated on the page.

**This changes the HANDOFF §4.4 conclusion.** The earlier attempt treated "Necord 7 is ESM" as "the app must become ESM". Nest's own guide says a CJS app can consume ESM-only v12 packages via `require(esm)`. **Measured 2026-12-04 (§8):** from a plain CommonJS script on Node 24.14.1, `require('@nestjs/core')` 12.6.3, `require('necord')` 7.1.1 and `require('discord.js')` 15.0.0-dev all succeed, and `NestFactory.createApplicationContext` with `NecordModule.forRoot(...)` gets through DI all the way to the gateway login (fails with `TokenInvalid` because the token was fake). So the **CJS-preserving path works at the package level** 🔎. Not yet checked: the TypeScript side (`module: nodenext` is already set, `tsconfig.json:3`, but the discord.js `.d.mts`/`.d.ts` typing split from HANDOFF §4.4 may still need the `paths` pin) and our other `@nestjs/*` satellites on v12.

---

## 2. (a) New features worth using

| Feature | Where it helps us | Needs upgrade? |
|---|---|---|
| **Components v2** (Container, Section, Text Display, Media Gallery, Thumbnail, Separator) | `src/shared/pagination/pagination.service.ts` (one message with a page body and nav buttons; button rows can sit inside the container); `sns-embed` / `pixiv` link re-embeds (Media Gallery shows up to 10 images natively instead of N embeds); `nhentai` gallery card; `mal`/`blue-archive` profile pages that currently juggle embeds and button rows | No (14.28 / builders 1.15) 🔎 |
| **Interaction contexts** (`contexts: [InteractionContextType.Guild]`) | Commands that call `interaction.guild!` crash in DMs: `src/features/misc/commands/check-info.commands.ts:30` (slash) and `:46` (user command). Mark guild-only commands as Guild context; leave DM-safe ones (`math`, `pick`, `currency-exchange`, `help`) open. Optionally add `integrationTypes: [UserInstall]` for user-installable utilities (`math`, `pick`, `currency-exchange`, `saucenao` message command) | No: passes through Necord meta 🔎 |
| **Modal Label + new modal inputs** | `src/features/quote/commands/quote-management.commands.ts:281-315` (save-quote modal). A Label gives the field a description. File Upload could attach an image to a quote; a checkbox could replace text flags | No (builders 1.14/1.15) |
| **Message snapshots (forwarding)** | `Quote this message` (`quote-management.commands.ts:277`) reads `message.content`/`embeds`, which are empty on a forwarded message. Fall back to `message.messageSnapshots.first()` | No 🔎 |
| **Fuzzy autocomplete / multiline string options** | `currency-exchange` autocomplete (`src/features/misc/commands/currency.commands.ts:18-33`) does its own `includes()` filter; the quote `content` field could become a multiline option | No (Discord-side) ⚠️ discord.js exposure of the multiline flag unverified |
| **20 MiB upload limit** | Any feature that downloads and re-uploads media (sns-embed, pixiv): we can raise our size guard if one exists. Memory caution: a 20 MiB buffer is ~4 % of our 512 MB | No |
| **Polls** | Optional "pick"/vote feature (`src/features/misc/commands/pick.commands.ts`) | No |
| **Primary guild / guild tags** (`User#primaryGuild`, Necord 7.1 events) | `check-info` user card could show the guild tag | Necord 7.1 for events; field already in 14.28 🔎 |
| **`BaseChannel#permissions` / `appPermissions`** (14.28) | Simplifies NSFW and permission checks in `nhentai` commands | No |

## 3. (b) Existing features that can be improved

1. **Pagination** (`src/shared/pagination/pagination.service.ts`)
   - `:83-85` uses deprecated `fetchReply: true` with an `as unknown as Message` cast. Switch to `withResponse: true` and read `response.resource?.message`.
   - `:198-208`: the menu mode adds one option per page; Discord caps a select at **25 options** ✅ ([components reference](https://docs.discord.com/developers/components/reference)), so >25 pages would make the API reject the message. Guard or chunk.
   - Collector lives in process memory for 120 s per paginated message. Fine at our scale. A Components-v2 rewrite could use stateless custom IDs (`pg:<page>`) so no collector is held; small RAM win, and pages survive a Render restart/spin-down (they currently die when the free instance sleeps).
2. **nhentai embed footer** prints `username#discriminator` → shows `name#0` for every migrated user (`src/features/nhentai/nhentai.events.ts:39`). Use `author.displayName` or `author.username`.
3. **Quote modal** uses `ActionRow + TextInput`, which Discord marks deprecated in modals (`quote-management.commands.ts:312-313`). Move to `LabelBuilder`.
4. **Jankenpon** `fetchReply: true` (`src/features/minigames/commands/jankenpon.commands.ts:65`) is unused (return value ignored). Just delete it.
5. **Guild-only commands** without contexts (see table above). Today a DM invocation of `/check-info` throws on `guild!`.
6. **Admin dashboard channel list** (`src/api/guilds/guilds.service.ts:22-33`) may now show `___hidden___` channels (obfuscation, 2026-11-16 ✅). Filter on the `CHANNEL_OBFUSCATED` flag or on `viewable`. ⚠️ Whether gateway-cached channels are obfuscated or only HTTP-listed ones are omitted is not fully clear from the changelog.

## 4. (c) Deprecated / removed items vs. this repo

Searched `src/` only (`legacy/` is excluded from the build in `tsconfig.json`).

| Item | Status upstream | Us |
|---|---|---|
| `username#discriminator` display | Discriminators are `0` for migrated users | **Affects us**: `src/features/nhentai/nhentai.events.ts:39` |
| `User#tag` | Still present in 14.28; the getter returns plain `username` when `discriminator` is `'0'`/`'0000'` (`discord.js/src/structures/User.js:327-333`) 🔎, so `.tag` itself never printed `#0`, the hand-built footer did. Treated as on its way out for v15 (guide silent ⚠️) | **Fixed in Phase 0** → `.username` at `src/api/health/health.service.ts:36`, `src/features/delivery-tracker/commands/track-edit.commands.ts:76`, `:125`, `track.commands.ts:670`, `:717`, `delivery-tracker.helper.ts:331`, `:354`, `:370`, `:384`, `:393` |
| OAuth DTO `discriminator: '0'` | — | `src/api/auth/auth.service.ts:23`, `:123`. Internal shape only, not used |
| `fetchReply` | Deprecated in 14.x 🔎, removed in v15 ✅ | **Affects us**: `src/shared/pagination/pagination.service.ts:83`, `src/features/minigames/commands/jankenpon.commands.ts:65` |
| `ephemeral` reply option | Removed in v15 ✅ | **Not used.** Every `ephemeral:` hit in `src/` is our own `PaginationOptions.ephemeral` (`pagination.service.ts:26`, `:42`), translated to `MessageFlags.Ephemeral` at `:57` and `:82`. All `deferReply` calls already use `flags` |
| `dmPermission` / `setDMPermission` | Deprecated → `contexts` 🔎; removed in v15 ✅ | **Not used** (no command sets it; the opportunity is to add `contexts`) |
| `ready` event | Deprecated, removed in v15 ✅ | **Not used**: `src/core/bot/bot.gateway.ts:12` uses `@Once('clientReady')`; `src/features/blue-archive/ba.service.ts:67` uses `Events.ClientReady` |
| `client.ws.ping` | Replaced by `Client#ping` in v15 ✅ | **Affects us (v15 only)**: `src/api/health/health.service.ts:35` |
| `getFocused(true)` | Parameter removed in v15 ✅ | **Affects us (v15 only)**: `src/features/misc/commands/currency.commands.ts:20` |
| Collector → `AsyncEventEmitter` | v15 ✅ | **Check in v15**: `pagination.service.ts:90-137` uses `.on('collect')` / `.on('end')`, which should still work (API-compatible ⚠️) |
| `SelectMenuBuilder`, `SelectMenuInteraction`, `isAnySelectMenu`, `ActionRow.from`, `Formatters`, `Emoji#url`, `Message#interaction`, `fetchPremiumStickerPacks`, `deleteMessageDays`, `NewsChannel`, `avatarDecoration`, `bulkDelete` return type, shard events/options | Removed in v15 ✅ | **Not used** (grep: no hits; we use `StringSelectMenuBuilder` at `src/features/hoyolab/commands/hoyolab-account.commands.ts:91` and `pagination.service.ts:198`) |
| ActionRow + TextInput in modals | Deprecated by Discord in favour of Label ✅ | **Affects us**: `src/features/quote/commands/quote-management.commands.ts:312-313` |
| Old pin endpoints / role `color` | Deprecated ✅ | **Not used** (no pin or role-colour code) |
| `GET /guilds/{id}/channels` omits hidden channels; obfuscated names | Live 2026-11-16 ✅ | **May affect** dashboard listing `src/api/guilds/guilds.service.ts:22-33` |
| Privileged intents review rule | 10k users ✅ | **Affects us only if we grow past 10k users**: `GuildMembers` and `MessageContent` (`src/core/bot/bot.module.ts:15`, `:20`). Text commands need `MessageContent` |
| Voice DAVE E2EE | Required 2026-03-01 ✅ | **Not used** (we request `GuildVoiceStates` at `bot.module.ts:17` but have no voice connections) |
| Duplicate `discord-api-types` (0.37 vs 0.38) | Necord 6/7 peer `^0.37.99` | **Affects us (types)**: enums imported from `discord-api-types` at top level are older than the ones discord.js uses. Low risk today ⚠️ |
| Floating Docker base `node:lts-alpine` | — | **Affects us**: `Dockerfile:2`, `:15`. Silent major Node bumps; pin it |

## 5. (d) Phased migration plan

Ordered by risk, lowest first. Each phase is a separate PR and a separate Render deploy. Rollback for every phase is the same mechanism: **Render dashboard → Deploys → "Rollback" to the previous deploy**, or `git revert` the merge commit and push to `main` (auto-deploy). Phases 0–2 don't touch the Discord command registration shape except where noted, so a rollback needs no command re-sync.

### Do Phase 3 (Nest 12 + Necord 7) and Phase 4 (discord.js 15) have to land together?

**No, they must not.** Necord 7.1.1 still peers `discord.js ^14` 🔎, and discord.js 15 is pre-release ✅. Phase 3 lands on discord.js 14.28. Phase 4 is **blocked** until (1) discord.js 15.0.0 is stable and (2) a Necord release declares v15 support. Phase 4 also requires Node ≥ 24.17, which Phase 2 provides.

---

### Phase 0: Hygiene on the current stack (no dependency changes). ✅ Implemented in commit `b983550`

Done: nhentai footer, `.tag` → `.username` (10 sites), pagination `withResponse` + menu fallback to buttons above 25 pages, jankenpon `fetchReply` removed, quote modal on `LabelBuilder`, Dockerfile pinned to `node:24-alpine` (the floating `lts` tag now resolves to Node 26 "Lithium", LTS since Oct 2026 per [nodejs.org/dist/index.json](https://nodejs.org/dist/index.json); local dev runs Node 24). `tsc --noEmit` and ESLint are clean. **The manual Discord checklist below has not been run yet.**

- **Scope**: fix the deprecated usages that exist today.
  - `nhentai.events.ts:39`: drop `#discriminator`.
  - `pagination.service.ts:79-86`: `fetchReply` → `withResponse`, remove the cast; guard menu mode to ≤ 25 options.
  - `jankenpon.commands.ts:65`: remove `fetchReply`.
  - User-facing `.tag` → `displayName` in delivery-tracker messages (optional, cosmetic).
  - Quote modal → `LabelBuilder` (`quote-management.commands.ts:281-315`).
- **Breaking changes**: none for users. The modal looks slightly different (label and description).
- **Files**: 4–6 files listed above.
- **Effort**: 1–2 h.
- **Memory/CPU**: none. No dependency changes; `withResponse` returns the same `Message` object `fetchReply` did. The Node 26 → 24 pin (if prod had picked up 26) may shift baseline RSS slightly either way ⚠️; compare `/api/health` `memory.rss` before and after deploy.
- **Manual Discord checklist**:
  - [ ] `/nhentai` gallery card (and the auto-embed on a pasted code): footer shows the plain username.
  - [ ] Paginated command in button mode (`/mal anime` search, `/buruaka student`): first/prev/next/last/exit work; ephemeral and public variants both work.
  - [ ] Paginated command in menu mode with >1 page; and with >25 pages if any command can produce that (otherwise unit-check the guard).
  - [ ] Pagination collector times out after 120 s and buttons are removed.
  - [ ] `/jankenpon` plays a full round and restart.
  - [ ] Message context menu "Quote this message" → modal opens; submit with and without embeds; quote is saved and retrievable (`$gq`, `/quote get`).
- **Rollback**: Render rollback; no data or schema changes.

### Phase 1: Command contexts and small API adoptions (no dependency changes). ✅ Implemented (commit after `1610c84`)

Done: `tsc --noEmit` and ESLint are clean. **The manual checklist below has not been run yet.**

- **Scope** (as implemented):
  - Shared constants `GUILD_ONLY` / `GUILD_AND_DM` in `src/shared/utils/command-contexts.util.ts`, applied to every slash and context-menu command:

    | Context | Commands | Why |
    |---|---|---|
    | `GUILD_ONLY` | `quote-*` (8 slash commands) and "Quote this message"; `check-info` and "Check user info"; `ba-notify`; the `nhentai` group and "Search NHentai" | need `guildId`, guild members or an NSFW guild channel |
    | `GUILD_AND_DM` | `buruaka`, `delivery`, `hoyolab`, `mal`, `novel` groups; `help`, `math`, `pick`, `currency-exchange`, `saucenao`, "Search SauceNAO", `jankenpon` | per-user or stateless. Correction to the earlier draft: `delivery` explicitly supports DMs (`track.commands.ts:67`, `isDm`), so it stays DM-enabled |

  - `check-info`: no more `guild!`. Slash and user command use `guild?.`; the user command falls back from cache to `members.fetch`; the `$checkinfo` text command (not covered by contexts) replies "only works in a server" in DMs.
  - "Quote this message" reads `targetMessage.messageSnapshots.first()` when present, so forwarded messages keep their content, embeds and attachments.
  - Dashboard channel list (`src/api/guilds/guilds.service.ts`) keeps only `ch.viewable` channels, which drops obfuscated `___hidden___` ones.
  - Docker pin was already done in Phase 0.
  - Not done (follow-up): the other text commands still use `message.guildId!` in DMs, e.g. the quote text commands (`$gq`, `$lq`…). Contexts don't apply to text commands. Also not done: `integrationTypes: [UserInstall]`, which needs the Developer Portal install settings changed first.
- **Breaking changes**: command availability changes (commands disappear from DMs). Command definitions change, so Necord re-registers them on boot. Global command propagation can take a while ⚠️ (Discord docs not re-checked).
- **Files**: ~6 `decorators.ts` + ~10 command files, `guilds.service.ts`, `quote-management.commands.ts`, `Dockerfile`.
- **Effort**: 2–4 h.
- **Memory/CPU**: none.
- **Manual checklist**:
  - [ ] In a guild, every slash command still appears and runs (one smoke run per group: `buruaka`, `delivery`, `hoyolab`, `mal`, `nhentai`, `novel`, plus `check-info`, `currency-exchange`, `help`, `math`, `pick`, `saucenao`, `jankenpon`).
  - [ ] In a DM with the bot: guild-only commands are hidden; DM-allowed ones work.
  - [ ] User context menu "Check user info" and message context menus "Search SauceNAO", "Quote this message" still work.
  - [ ] Forward a message into a channel, then "Quote this message" on the forward → content is captured.
  - [ ] Text commands with prefix and aliases (`$ce`, `$nh`, `$jkp`, `$info`…) still work (not affected, regression check).
  - [ ] `/api/health` still reports ready; Render deploy log shows the expected Node version.
- **Rollback**: Render rollback. The previous build re-registers the old command definitions on boot.

### Phase 2: Components v2 adoption (no dependency changes, opt-in). ✅ Implemented (commit after `5c90b61`)

Done: `tsc`, ESLint and `nest build` are clean. An offline check built worst-case cards (4096-char description, 25 fields, 35 photos + 2 videos, two action rows) and validated them with the builders' `toJSON()`: at most **4000** text characters and **19/40** components. **The manual checklist below has not been run yet.**

- **Scope** (as implemented):
  - `src/shared/components-v2/`: `embedToContainer()` turns an existing embed into a Container, so the feature embed builders are reused. It maps accent colour, author line, linked title, description (thumbnail as Section accessory), fields (consecutive one-line inline fields share a line), image plus extra images as Media Galleries (≤ 10 items each), footer and timestamp, and action rows. A shared `TextBudget` enforces the 4000-char limit per message and never cuts the footer. Also `v2PlainText()` to read the text back out of a v2 message.
  - `PaginationService`:
    - New `layout: 'v2'` option (default stays `'embed'`).
    - With v2, a page's own rows (detail buttons) show **on every page** next to the navigation. Before, multi-page results lost them.
    - The collector now only handles `pg_*` IDs, so it no longer double-acknowledges detail buttons.
    - On timeout or exit the page is kept and only the navigation is removed, now via `interaction.editReply`, which also works for ephemeral replies.
  - `sns-embed` (X/TikTok): one v2 card with all photos and uploaded videos (`attachment://…`) in galleries, up to 40 media. TikTok slideshows are now **one** message instead of several. The video size warning becomes a Text Display.
  - `pixiv`: one card with up to 10 pages (was 4), plus "+N more".
  - `mal` (anime, manga, character, people, genres and the detail-button lists) and `buruaka student`:
    - Paginate with `layout: 'v2'`.
    - Detail buttons carry the entity ID (`animeCharacters/<mal_id>`, `studentProfile/<Id>`…). Routes use `name{/:id}`, so **old embed messages** with bare IDs still work through the old embed-parsing fallback.
  - `nhentai`: single-gallery replies and paginated search are v2 cards. Replies with several galleries (text-command search, several codes) stay embeds, because ten v2 cards would exceed the 40-component and 4000-char limits.
  - "Quote this message" and "Search NHentai" read the Text Display text of v2 messages; the modal prefill is capped at 4000 chars.
  - **Dropped from the draft:** "stateless pagination that survives restarts". Pages are built from API results held in memory, so surviving a restart would require re-fetching per feature. The in-memory collector stays.
  - Unchanged (embed layout): `quote`, `delivery`, `novel` search, `saucenao`, statistics/themes/profile detail replies.
- **Breaking changes**: visual only. v2 messages can't be edited back to embeds; old messages keep working.
- **Memory/CPU**: negligible. Same data, a few more builder objects per message; no new caches. Compare `/api/health` RSS after deploy.
- **Manual checklist** (run once after deploy):
  - [ ] **X/Twitter**: text-only tweet → one card (author, title, text, footer), original link embed suppressed.
  - [ ] **X/Twitter**: 1-photo and 4-photo tweets → photos in the card's gallery.
  - [ ] **X/Twitter**: tweet with a small video → video plays in the gallery; an oversized video → warning line.
  - [ ] **TikTok**: video; photo slideshow (ideally > 10 photos) → one message, several galleries.
  - [ ] **Pixiv**: single image; multi-page (> 10 → 10 shown plus "+N more"); NSFW illust in a non-NSFW channel is still blocked.
  - [ ] `/mal anime search` with several results → navigation **and** detail buttons on every page; page content changes.
  - [ ] On page 2–3, each detail button (Characters, Episodes, Themes, Statistics, Staff) opens the right anime.
  - [ ] Same for `/mal manga search` (Characters, Statistics), `/mal character`, `/mal people`, `/mal anime genres`.
  - [ ] `/buruaka student` plus its 5 buttons (Profile, Stats, Skills, Weapon, Gear).
  - [ ] Both `display` = false (ephemeral) and public.
  - [ ] Another user clicking the navigation gets "This is not your interaction".
  - [ ] After 120 s, or ❌, navigation disappears and the page stays (ephemeral too).
  - [ ] An **old** pre-deploy `mal`/`student` embed message: detail buttons still work.
  - [ ] **nhentai**: a code in an NSFW channel → v2 card; `/nhentai` search with several pages; text search with several results → embeds as before.
  - [ ] **Regression**: `quote list`, `delivery` list, `novel` search and `saucenao` still look and page as before.
  - [ ] "Quote this message" on one of the bot's v2 cards → text is captured.
  - [ ] Look at one card of each kind on **desktop and mobile**.
  - [ ] `/api/health` RSS before and after deploy.
- **Rollback**: Render rollback, or `git revert` the Phase 2 commit. Per feature, drop `layout: 'v2'` (pagination) or use `PixivIllustListEmbeds` / `NHentaiEmbed` again (still exported). The old multi-embed X/TikTok builder was replaced, so reverting the commit is the way back for `sns-embed`.

### Phase 3: NestJS 11 → 12 + Necord 6.14 → 7.1, keeping CommonJS (dependency upgrade). ✅ Implemented (commit after `72632a9`)

The app stays **CommonJS**; no ESM conversion was needed. **Not yet verified against a live gateway and MongoDB**: see the checklist.

- **Dependencies** (`package.json` and lockfile):
  - All `@nestjs/*` packages moved to 12: common/core/platform-express/platform-socket.io/websockets/testing 12.6.3, config 12.1.1, swagger 12.1.3, mongoose 12.0.2, schedule 12.0.4, axios 12.0.2, cache-manager 12.0.5, jwt 12.0.5, passport 12.0.2, event-emitter 12.0.3, cli 12.0.15, schematics 12.0.17.
  - `necord` 7.1.1; `typescript` ~6.0.3. typescript-eslint 8 supports TS < 6.1; TS 7 stays deferred.
  - discord.js stays 14.28.1.
- **Code and config changes the upgrade required**:
  - `tsconfig.json`: `"strict": false`. TS 6 turns `strict` on by default, which produced 170 `TS2564` errors; the previous per-flag settings are kept.
  - `tsconfig.json`: `paths` pins `discord.js` to `typings/index.d.ts`. Necord 7 (ESM) sees `index.d.mts`, our CJS code sees `index.d.ts`, and the two `CacheFactory` types clashed in `bot.module.ts` (the HANDOFF §4.4 typing split).
  - `tsconfig.json`: dropped `baseUrl` (deprecated in TS 6; no import used it).
  - `tsconfig.build.json`: explicit `rootDir: ./src` (TS 6 no longer infers it; keeps `dist/main.js`), and `tsBuildInfoFile` moved into `dist/`.
  - `src/core/config/config.module.ts`: `@nestjs/config` 12 validates through Standard Schema. Joi options now go in `validationOptions.libraryOptions`. The package still defaults `allowUnknown: true` for Joi, so the rest of `process.env` is not rejected.
- **Checked, no change needed**:
  - No `@Optional()` in `src/`.
  - Lifecycle ordering is safe: Necord logs in in `onApplicationBootstrap`, after `BaService.onModuleInit` has registered its `clientReady` listener.
- **Verified locally** (Node 24.14.1):
  - `tsc`, `nest build`, `npm run lint` and `npm test` all pass.
  - `node dist/main.js` with a fake env (fake token, MongoDB pointed at a closed port) initialises 40 modules, Necord's command, component, modal and text-command modules included, with no DI or `ERR_REQUIRE_*` errors. It stops only on the unreachable MongoDB, as Nest 11 does in the same setup (39 modules; the extra one is `@nestjs/config` 12's `ConfigLoadedModule`). Modules that need a live DB connection or gateway were **not** exercised.
- **Local Node note**: `@nestjs/cli` 12's `@angular-devkit/core` wants Node ≥ 24.15 (local is 24.14.1). npm only warns and the build works. Update local Node to 24.15+ to silence it. Docker `node:24-alpine` is 24.23.
- **Memory/CPU** (measured, §8): load-time RSS **+17 MB** (heap +3 MB), peak boot RSS **+20 MB** (190 → 209 MB). Most of it is the ESM loader that `require(esm)` initialises for the first ESM package (`@nestjs/common` +13 MB), plus Necord +6 MB and Swagger +4 MB. Expected idle on Render: ~315 → **~335 MB** of 512 MB. This is below the +30 MB abort threshold; confirm on Render.
- **Manual checklist** (after deploy):
  - [ ] Render deploy log: `npm ci` and `nest build` succeed; the app reaches `clientReady` ("Bot logged in as …"); `/api/health` returns ready. Note boot time.
  - [ ] `/api/health` `memory.rss` after ~10 min idle: compare with ~315 MB; abort/rollback if above ~345 MB.
  - [ ] Both MongoDB connections up (main and BA) in `/api/health`.
  - [ ] One slash command per group, one context menu, one text command with an alias (e.g. `$nh`, `$info`), one modal (Quote this message), autocomplete (`/currency-exchange`).
  - [ ] Buttons with params (`track_accept/:code/:ownerId`, `animeCharacters/<id>`), select (`hoyoSelectAccount`).
  - [ ] `messageCreate` listeners: an nhentai code, a Pixiv link, an X link.
  - [ ] Cron jobs keep firing (check logs for delivery tracker / syosetu / hoyolab / BA notify on their next schedule).
  - [ ] REST/API: login (JWT), `GET` guilds, Swagger UI page, socket.io gateway connects.
  - [ ] A missing or invalid required env var still fails fast at boot with a readable message (config validation).
- **Rollback**: Render rollback to the previous deploy, or `git revert` this commit (dependency and config changes only).

### Phase 4: discord.js 14 → 15 (blocked)

- **Preconditions**: discord.js 15.0.0 stable on npm `latest`; a Necord release whose peer range includes `discord.js ^15`; Node ≥ 24.17 in Docker (Phase 1 pin, bumped if needed). Phase 3 done.
- **Scope**: bump `discord.js` (and drop the top-level `discord-api-types` duplicate if Necord's peer allows).
  - `client.ws.ping` → `client.ping` (`health.service.ts:35`).
  - `getFocused(true)` → `getFocused()` (`currency.commands.ts:20`).
  - Any remaining `fetchReply` (gone after Phase 0).
  - Verify collectors under `AsyncEventEmitter` (`pagination.service.ts:90-137`).
  - Re-check `User#tag` usage (⚠️ v15 status unknown).
  - Re-check `RoleManager#fetch` / thread fetches that now throw (grep: none today).
- **Breaking changes**: see §1.2. Per the audit, the surface in this repo is small (2 hard hits plus Phase 0 leftovers), thanks to Phase 0.
- **Files**: `package.json`, lockfile, `health.service.ts`, `currency.commands.ts`, `pagination.service.ts`, `Dockerfile`.
- **Effort**: 2–4 h of code once unblocked, plus a soak period.
- **Memory/CPU** (measured at load time, §8): discord.js 15.0.0-dev vs 14.28.1: **+2.1 MB RSS** (89.0 vs 86.9 MB), heap used +0.4 MB; V8 reserves +17 MB more heap (`heapTotal` 52 vs 35 MB) but little of it is touched. v15 also loads via `require()` from CJS. **Not measured:** steady state with a live gateway session (caches, `@discordjs/ws` 3, `undici` 8). Watch idle RSS and gateway reconnects over a full Render sleep/wake cycle.
- **Manual checklist**: the Phase 3 list, plus:
  - [ ] Gateway reconnect after a Render spin-down and keep-alive wake.
  - [ ] `/api/health` latency field populated.
  - [ ] Autocomplete still filters.
  - [ ] DMs and partial channels: delivery-tracker DM invites (`delivery-tracker.helper.ts:370-414`) send and later fetch the invite message.
- **Rollback**: Render rollback; or pin `discord.js@14.28.x` in a revert commit. Command definitions are unchanged by this phase, so no re-registration issue.

## 6. Top risks

1. **ESM interop in Phase 3 (done, needs live confirmation).** Nest 12 + Necord 7 build and boot from CommonJS (§5 Phase 3). Risk left: behaviour that only shows with a live gateway and DB (cron, Mongoose 12 adapter, socket.io). Mitigation: Phase 3 checklist, Render rollback.
2. **Memory headroom on Render free.** ~315 MB idle of 512 MB. Phase 3 costs about **+17–20 MB RSS**, mostly the ESM loader (§8), which brings the expected idle to ~335 MB. discord.js 15 measured +2 MB at load; its live-gateway cost is unknown. Media-heavy v2 features (20 MiB uploads buffered in memory) remain a spike risk. Mitigation: compare `/api/health` RSS before and after every phase; abort threshold ~+30 MB.
3. **Necord lags discord.js v15.** No Necord release supports v15 yet; forcing it would break peer deps and decorators. Mitigation: Phase 4 stays blocked; Phases 0–2 already deliver the new Discord features on v14.
4. **Command registration churn (Phase 1/2).** Changing `contexts` re-registers global commands; a mistake hides commands from users, and propagation may lag. Mitigation: test on a dev bot or with `guilds:` scoping first.
5. **Components v2 is one-way per message** and drops `content`/`embeds`; per-client rendering differs. Mitigation: per-feature opt-in, test on mobile and desktop, keep the embed path.

Smaller: the floating `node:lts-alpine` base can jump Node majors silently; duplicate `discord-api-types` versions; privileged-intent review if the bot crosses 10k users; channel obfuscation in the dashboard.

## 7. Recommended first phase

**Phase 0 together with the Docker Node pin from Phase 1.** It needs no dependency changes, takes about two hours, removes every v15-removed API we use except two one-liners, and fixes a visible bug (`name#0` in nhentai footers). Then do Phase 1 (contexts, which also fixes the `/check-info` DM crash), and Phase 2 at leisure. Schedule the Phase 3 spike separately. Leave Phase 4 parked until Necord ships v15 support.

## 8. Memory benchmark (2026-12-04)

**Method.** Four isolated installs (`npm i --ignore-scripts`):
- (a) `discord.js@14.28.1`
- (b) `discord.js@15.0.0-dev.1796299384`
- (c) `@nestjs/core@11.2.12` + `necord@6.14.0` + `discord.js@14.28.1`
- (d) `@nestjs/core@12.6.3` + `necord@7.1.1` + `discord.js@14.28.1`

A CommonJS script loaded each stack with `require()`, built a `Client` with the production options from `src/core/bot/bot.module.ts` (same intents, partials, cache limits and sweepers), and for (c)/(d) bootstrapped `NestFactory.createApplicationContext` with `NecordModule.forRoot(...)` up to the gateway login. A fake token was used, so login fails with `TokenInvalid`. Memory was read with `process.memoryUsage()` after two forced GCs (`--expose-gc`). Three runs each; medians below. Node 24.14.1 on Windows 11. On exit, Windows printed a libuv `UV_HANDLE_CLOSING` assertion after `process.exit` in the Nest runs; it happened after measurement and did not affect results.

| Stack | Point measured | RSS (MB) | heapUsed (MB) | heapTotal (MB) |
|---|---|---|---|---|
| (a) discord.js 14.28.1 | Client constructed | 86.9 | 17.2 | 34.7 |
| (b) discord.js 15-dev | Client constructed | 89.0 | 17.6 | 52.1 |
| (c) Nest 11 + Necord 6.14 | app context bootstrapped | 126.5 | 26.6 | 61.3 |
| (d) Nest 12 + Necord 7.1.1 | app context bootstrapped | 127.7 | 26.4 | 61.4 |

Baseline (empty Node process): ~47.2 MB RSS. All four stacks loaded with plain `require()`; no `ERR_REQUIRE_ESM` / `ERR_REQUIRE_ASYNC_MODULE`.

**Limits.** This measures load and bootstrap cost, not steady state: no live gateway session, no guild/member/message caches, and none of our other modules (Mongoose, Swagger, socket.io, feature services). Those parts are the same across the compared stacks, except that discord.js 15's gateway and REST internals differ at runtime, which this cannot show. Phase 0 changes no dependencies, so it was not benchmarked. A full-app measurement needs a dev bot token and a dev MongoDB; with the prod token, the bot would answer twice.

### 8.1 Full-dependency follow-up (Phase 3, 2026-12-04)

The minimal benchmark above loaded only `@nestjs/core`, Necord and discord.js and **understated** the Nest 12 cost. Two broader measurements, Node 24.14.1, medians:

| Measurement | Nest 11 + Necord 6.14 (main) | Nest 12 + Necord 7.1.1 (Phase 3) | Δ |
|---|---|---|---|
| `require` of all 14 `@nestjs/*` packages + Necord + discord.js, after GC: RSS / heapUsed | 144.3 / 47.6 MB | 161.0 / 50.5 MB | **+16.7 / +2.9 MB** |
| Peak RSS / heapUsed while booting the full app (`node dist/main.js`, fake env, until MongoDB fails), 3 runs | 189.6 / 92.1 MB | 209.2 / 109.7 MB | **+19.6 / +17.6 MB** |

Per package (load RSS, Nest 11 → 12): `@nestjs/common` 13 → 26 MB (the first ESM module loaded pays for the ESM loader), Necord 34 → 39 MB, Swagger 3 → 7 MB; the others are within ±2 MB. The boot run's heap difference is larger than the load-only one; part of it may be Nest 12 runtime structures ⚠️ not broken down further.

## 9. Sources

- Discord: [change log](https://docs.discord.com/developers/change-log) · [API reference/versioning](https://docs.discord.com/developers/reference) · [components reference](https://docs.discord.com/developers/components/reference)
- discord.js: [GitHub releases](https://github.com/discordjs/discord.js/releases) · [releases p.2](https://github.com/discordjs/discord.js/releases?page=2) · [v15 guide (source)](https://raw.githubusercontent.com/discordjs/discord.js/main/apps/guide/content/docs/v15/index.mdx) · [main docs](https://discord.js.org/docs/packages/discord.js/main) · [package.json on main](https://raw.githubusercontent.com/discordjs/discord.js/main/packages/discord.js/package.json) · [npm versions](https://www.npmjs.com/package/discord.js?activeTab=versions)
- Necord: [releases](https://github.com/necordjs/necord/releases) · [CHANGELOG](https://github.com/necordjs/necord/blob/master/CHANGELOG.md) · [introduction](https://necord.org/introduction) · [npm](https://www.npmjs.com/package/necord?activeTab=versions)
- NestJS: [migration guide (v12)](https://docs.nestjs.com/migration-guide)
- Local verification: `npm view <pkg> dist-tags|engines|peerDependencies|time` (2026-12-04); `node_modules/discord.js/typings/index.d.ts` (14.28.1); `node_modules/@discordjs/builders/dist/index.d.ts` (1.15.0); `node_modules/necord/dist/commands/slash-commands/slash-command.discovery.d.ts` (6.14.0)
- Repo context: `HANDOFF-render-migration.md` §4.4, §6

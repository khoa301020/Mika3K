import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Composer, Context, InlineKeyboard } from 'grammy';
import { TelegramService } from '../../core/telegram';
import { AppCacheService } from '../../shared/cache';
import { HoyolabService } from './hoyolab.service';
import { HoyolabNotifier } from './hoyolab.notifier';
import {
  failText,
  HoyolabStatusService,
  TRosterGame,
} from './hoyolab-status.service';
import {
  characterRich,
  elU,
  IRosterEntry,
  IRosterFilter,
  sortRoster,
  rvcv,
} from './hoyolab-characters.view';
import { GAME_STYLE } from './hoyolab-card';
import { discordToTelegramHtml } from './hoyolab-telegram.format';
import { richEscape } from './hoyolab-telegram.rich';

export const TG_LINK_PREFIX = 'hoyolab-tglink:';
export const TG_LINK_TTL_MS = 10 * 60 * 1000;

const STATE_TTL_MS = 15 * 60 * 1000;
/** Characters per roster page: a 10-row table, numbered buttons 1–10. */
const TG_PAGE = 10;

interface ITgRosterState {
  game: TRosterGame;
  uid: string;
  nickname: string;
  roster: IRosterEntry[];
  filter: IRosterFilter;
  hsr?: any;
}

/** Telegram roster page: rich Markdown (overview + table) and its keyboard. */
export function tgRosterView(s: ITgRosterState) {
  const style = GAME_STYLE[s.game];
  const counts = new Map<string, number>();
  for (const c of s.roster)
    counts.set(c.element, (counts.get(c.element) ?? 0) + 1);
  const byCount = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const list = sortRoster(s.roster).filter(
    (c) => !s.filter.element || c.element === s.filter.element,
  );
  const pages = Math.max(1, Math.ceil(list.length / TG_PAGE));
  const page = Math.min(Math.max(0, s.filter.page), pages - 1);
  const items = list.slice(page * TG_PAGE, (page + 1) * TG_PAGE);
  const five = s.roster.filter((c) => c.rarity === 5).length;
  const cell = (t: string) => richEscape(t);
  const ref = s.game === 'genshin' ? 'R' : 'S';
  const cons = s.game === 'genshin' ? 'C' : 'E';
  const markdown = [
    `# ${style.emoji} Nhân vật · ${richEscape(s.nickname)}`,
    `_${style.name} · UID \`${s.uid}\`_`,
    `**${s.roster.length}** nhân vật · **${five}** ★5 · **${s.roster.length - five}** ★4  \n` +
      byCount.map(([e, n]) => `${elU(e)} ${n}`).join('  '),
    [
      `| # | Nhân vật | ${cons}·Lv | ${s.game === 'genshin' ? 'Vũ khí' : 'Nón ánh sáng'} | ${s.game === 'hsr' ? 'Rating' : 'RV · CV'} |`,
      '|--:|:--|:--|:--|:--|',
      ...items.map(
        (c, i) =>
          `| ${i + 1} | ${elU(c.element)} ${cell(c.name)} | ${cons}${c.cons}·${c.level} | ${cell(c.weapon ?? '')}${c.refine ? ` ${ref}${c.refine}` : ''} | ${rvcv(c)} |`,
      ),
    ].join('\n'),
    s.game === 'hsr'
      ? '_Bấm số để xem build · Rating: điểm di vật theo fribbels_'
      : '_Bấm số để xem build · RV: tổng lượt roll dòng phụ · CV: 2×CR + CD_',
  ].join('\n\n');

  const kb = new InlineKeyboard();
  items.forEach((c, i) => {
    if (i === 5) kb.row();
    kb.text(String(i + 1), `hc:c:${c.id}`);
  });
  kb.row()
    .text(page > 0 ? '◀' : '·', page > 0 ? `hc:p:${page - 1}` : 'hc:noop')
    .text(`${page + 1}/${pages}`, 'hc:noop')
    .text(
      page < pages - 1 ? '▶' : '·',
      page < pages - 1 ? `hc:p:${page + 1}` : 'hc:noop',
    );
  return { markdown, kb };
}

/**
 * Telegram side of HoYoLAB: `/hoyolink` binds the chat to a Discord user;
 * `/status`, `/endgame`, `/diary` and `/characters` read that user's data.
 */
@Injectable()
export class HoyolabTelegramHandler implements OnModuleInit {
  private readonly logger = new Logger(HoyolabTelegramHandler.name);

  constructor(
    private readonly telegram: TelegramService,
    private readonly cache: AppCacheService,
    private readonly hoyolab: HoyolabService,
    private readonly status: HoyolabStatusService,
    private readonly notifier: HoyolabNotifier,
  ) {}

  onModuleInit(): void {
    if (!this.telegram.enabled) return;
    const c = new Composer<Context>();
    // Codes stay private; lookups also work in groups (as the sender).
    c.chatType('private').command('hoyolink', async (ctx) => {
      const code = ctx.match.trim().toUpperCase();
      const key = `${TG_LINK_PREFIX}${code}`;
      const discordId = code ? await this.cache.get<string>(key) : undefined;
      if (!discordId) {
        await ctx.reply(
          '❌ Mã không đúng hoặc đã hết hạn. Tạo mã mới bằng /hoyolab link trên Discord.',
        );
        return;
      }
      await this.cache.del(key);
      await this.hoyolab.linkTelegram(discordId, String(ctx.from.id));
      await ctx.reply('✅ Đã liên kết. Nhắc nhở HoYoLAB sẽ được gửi tới đây.');
    });
    c.command('status', (ctx) =>
      this.run(ctx, async (user, chat) => {
        const card = await this.status.card(user);
        if (!card) return ctx.reply('❌ Không có tài khoản game.');
        await this.notifier.toTelegram(chat, card);
      }),
    );
    c.command('endgame', (ctx) =>
      this.run(ctx, async (user, chat) => {
        const { card, error } = await this.status.endgame(user);
        if (!card) return ctx.reply(this.plain(error!), { parse_mode: 'HTML' });
        await this.notifier.toTelegram(chat, card);
      }),
    );
    c.command('diary', (ctx) =>
      this.run(ctx, async (user, chat) => {
        const n = Number(ctx.match.trim());
        const month = n >= 1 && n <= 12 ? n : undefined;
        const { card, error } = await this.status.diary(user, month);
        if (!card) return ctx.reply(this.plain(error!), { parse_mode: 'HTML' });
        await this.notifier.toTelegram(chat, card);
      }),
    );
    c.command('hoyoroll', (ctx) =>
      this.run(ctx, async (user, chat) => {
        const arg = ctx.match.trim().toLowerCase();
        const only =
          arg === 'genshin' || arg === 'hsr' || arg === 'zzz' ? arg : undefined;
        const { card, error } = await this.status.pulls(user, only);
        if (!card) return ctx.reply(this.plain(error!), { parse_mode: 'HTML' });
        // One message per account: a long history must not hit the size cap.
        const parts = card.games.flatMap((g) =>
          g.accounts.map((a) => ({ game: g.game, a })),
        );
        for (const [i, p] of parts.entries())
          await this.notifier.toTelegram(chat, {
            title: card.title,
            games: [{ game: p.game, accounts: [p.a] }],
            notice: i === parts.length - 1 ? card.notice : undefined,
          });
      }),
    );
    c.command('characters', (ctx) =>
      this.run(ctx, async (user) => {
        const accounts = (['genshin', 'hsr'] as const).flatMap((g) =>
          this.status.accounts(user, g).map((a) => ({ ...a, game: g })),
        );
        if (!accounts.length)
          return ctx.reply('❌ Không có tài khoản Genshin / Star Rail.');
        if (accounts.length === 1)
          return this.openRoster(ctx, accounts[0].game, accounts[0].game_uid);
        const kb = new InlineKeyboard();
        accounts.forEach((a, i) => {
          if (i) kb.row();
          kb.text(
            `${GAME_STYLE[a.game].emoji} ${a.nickname} · ${a.game_uid}`,
            `hc:a:${a.game}:${a.game_uid}`,
          );
        });
        return ctx.reply('Chọn tài khoản:', { reply_markup: kb });
      }),
    );
    c.callbackQuery(/^hc:a:(genshin|hsr):(\d+)$/, async (ctx) => {
      await ctx.answerCallbackQuery();
      await this.openRoster(
        ctx,
        ctx.match[1] as TRosterGame,
        ctx.match[2],
        true,
      );
    });
    c.callbackQuery(/^hc:e:(\w+)$/, (ctx) =>
      this.refilter(ctx, () => ({
        element: ctx.match[1] === 'all' ? undefined : ctx.match[1],
        page: 0,
      })),
    );
    c.callbackQuery(/^hc:p:(\d+)$/, (ctx) =>
      this.refilter(ctx, (s) => ({ ...s.filter, page: Number(ctx.match[1]) })),
    );
    c.callbackQuery('hc:noop', (ctx) => ctx.answerCallbackQuery());
    c.callbackQuery(/^hc:c:(\d+)$/, (ctx) =>
      this.showCharacter(ctx, ctx.match[1]),
    );
    this.telegram.use(c);
  }

  private plain = (s: string) => discordToTelegramHtml(s);
  private key = (chat: number) => `hoyoTgChar:${chat}`;

  /** Runs `fn` for the Discord user linked to this chat. */
  private async run(
    ctx: Context,
    fn: (user: any, chat: string) => Promise<unknown>,
  ) {
    // Reply where the command was typed; the account is the sender's.
    const chat = String(ctx.chat!.id);
    const user = await this.hoyolab.getUserByTelegram(String(ctx.from!.id));
    if (!user) {
      await ctx.reply(
        '❌ Telegram của bạn chưa liên kết HoYoLAB. Trên Discord dùng /hoyolab link platform:Telegram để lấy mã, rồi gửi /hoyolink <mã> trong chat riêng với bot.',
        { reply_parameters: { message_id: ctx.msg!.message_id } },
      );
      return;
    }
    await ctx.replyWithChatAction('typing');
    try {
      await fn(user, chat);
    } catch (e) {
      this.logger.warn(`telegram hoyolab: ${(e as Error)?.message}`);
      await ctx.reply(this.plain(failText(e)), { parse_mode: 'HTML' });
    }
  }

  private async account(chat: number, game: TRosterGame, uid: string) {
    const user = await this.hoyolab.getUserByTelegram(String(chat));
    return this.status.accounts(user, game).find((a) => a.game_uid === uid);
  }

  private async openRoster(
    ctx: Context,
    game: TRosterGame,
    uid: string,
    edit = false,
  ) {
    const chat = ctx.from!.id;
    const account = await this.account(chat, game, uid);
    if (!account) return ctx.reply('❌ Không tìm thấy tài khoản này.');
    try {
      const { roster, hsr } = await this.status.roster(account, game);
      const s: ITgRosterState = {
        game,
        uid,
        nickname: account.nickname,
        roster,
        filter: { page: 0 },
        hsr,
      };
      await this.cache.set(this.key(chat), s, STATE_TTL_MS);
      const { markdown, kb } = tgRosterView(s);
      return this.putRoster(ctx, markdown, kb, edit);
    } catch (e) {
      return ctx.reply(this.plain(failText(e)), { parse_mode: 'HTML' });
    }
  }

  /** Sends or edits the roster rich message (raw API: rich_message). */
  private putRoster(
    ctx: Context,
    markdown: string,
    kb: InlineKeyboard,
    edit: boolean,
  ) {
    const raw = this.telegram.bot!.api.raw as any;
    const base = {
      chat_id: ctx.chat!.id,
      rich_message: { markdown },
      reply_markup: kb,
    };
    return edit
      ? raw.editMessageText({
          ...base,
          message_id: ctx.callbackQuery!.message!.message_id,
        })
      : raw.sendRichMessage(base);
  }

  private async state(ctx: Context) {
    const s = await this.cache.get<ITgRosterState>(this.key(ctx.from!.id));
    if (!s)
      await ctx.answerCallbackQuery({
        text: '⌛ Danh sách đã hết hạn, gõ lại /characters.',
        show_alert: true,
      });
    return s;
  }

  private async refilter(
    ctx: Context,
    next: (s: ITgRosterState) => IRosterFilter,
  ) {
    const s = await this.state(ctx);
    if (!s) return;
    s.filter = next(s);
    await this.cache.set(this.key(ctx.from!.id), s, STATE_TTL_MS);
    await ctx.answerCallbackQuery();
    const { markdown, kb } = tgRosterView(s);
    // "message is not modified" when the same filter is tapped again
    await this.putRoster(ctx, markdown, kb, true).catch(() => undefined);
  }

  private async showCharacter(ctx: Context, id: string) {
    const s = await this.state(ctx);
    if (!s) return;
    await ctx.answerCallbackQuery({ text: 'Đang tải build…' });
    try {
      const account = await this.account(ctx.from!.id, s.game, s.uid);
      if (!account) throw new Error('account gone');
      const d = await this.status.detail(account, s.game, id, s.hsr);
      await this.telegram.bot!.api.sendRichMessage(ctx.chat!.id, {
        markdown: characterRich(s.game, d),
      });
    } catch (e) {
      this.logger.warn(`tg character: ${(e as Error)?.message}`);
      await ctx.reply(this.plain(failText(e)), { parse_mode: 'HTML' });
    }
  }
}

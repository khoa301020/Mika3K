import { Injectable, Logger } from '@nestjs/common';
import { MessageFlags } from 'discord.js';
import type {
  ButtonContext,
  SlashCommandContext,
  StringSelectContext,
} from 'necord';
import {
  Button,
  Context,
  Options,
  SelectedStrings,
  StringSelect,
  Subcommand,
} from 'necord';
import { AppCacheService } from '../../../shared/cache';
import { HoyolabCharactersDto, HoyolabDiaryDto } from '../dto/hoyolab.dto';
import { HoyolabService } from '../hoyolab.service';
import { HoyolabRecordService } from '../hoyolab-record.service';
import { HsrRelicSets } from '../hoyolab-relic-sets.service';
import { HsrScoringWeights } from '../hoyolab-hsr-weights.service';
import {
  characterView,
  genshinDetail,
  genshinRoster,
  hsrDetail,
  hsrRoster,
  IRosterEntry,
  IRosterFilter,
  ROSTER_IDS,
  rosterView,
} from '../hoyolab-characters.view';
import {
  diaryCard,
  diaryLines,
  endgameCard,
  endgameLines,
  genshinEndgame,
  hsrEndgame,
} from '../hoyolab-extras.messages';
import { renderCardDiscord } from '../hoyolab-card';
import type { IHoYoLABGameAccount } from '../types/hoyolab';
import { HoyolabCookieExpiredError } from '../hoyolab.service';
import { HoyolabCommandDecorator } from './decorators';

const STATE_TTL_MS = 15 * 60 * 1000;

interface IRosterState {
  game: 'genshin' | 'hsr';
  uid: string;
  nickname: string;
  roster: IRosterEntry[];
  filter: IRosterFilter;
  /** HSR avatar/info data (builds come with the roster). */
  hsr?: any;
}

type TAccount = IHoYoLABGameAccount & { cookie: string };

@Injectable()
@HoyolabCommandDecorator()
export class HoyolabExtrasCommands {
  private readonly logger = new Logger(HoyolabExtrasCommands.name);

  constructor(
    private readonly hoyolabService: HoyolabService,
    private readonly record: HoyolabRecordService,
    private readonly relicSets: HsrRelicSets,
    private readonly weights: HsrScoringWeights,
    private readonly cache: AppCacheService,
  ) {}

  private key = (userId: string) => `hoyoChar:${userId}`;

  /** The user's accounts for one game, highest level first. */
  private async accounts(userId: string, game: string): Promise<TAccount[]> {
    const user = await this.hoyolabService.getUserInfo(userId);
    return (user?.hoyoUsers ?? [])
      .filter((h) => !h.cookieExpiredNotifiedAt)
      .flatMap((h) =>
        (h.gameAccounts ?? [])
          .filter((a) => a.game === game)
          .map((a) => ({ ...a, cookie: h.cookieString })),
      )
      .sort((a, b) => (b.level ?? 0) - (a.level ?? 0));
  }

  private failText(e: unknown) {
    return e instanceof HoyolabCookieExpiredError
      ? '❌ Cookie HoYoLAB đã hết hạn. Dùng `/hoyolab login` hoặc `/hoyolab save` để cập nhật.'
      : '❌ HoYoLAB không trả dữ liệu, thử lại sau. (Có thể cần bật hiển thị Battle Chronicle trên HoYoLAB.)';
  }

  @Subcommand({
    name: 'characters',
    description: 'Xem nhân vật và build (Genshin / Star Rail)',
  })
  public async characters(
    @Context() [interaction]: SlashCommandContext,
    @Options() dto: HoyolabCharactersDto,
  ) {
    await interaction.deferReply();
    const [account] = (
      await this.accounts(interaction.user.id, dto.target)
    ).filter((a) => !dto.uid || a.game_uid === dto.uid);
    if (!account)
      return interaction.editReply({
        content:
          '❌ Không tìm thấy tài khoản game này. Lưu cookie bằng `/hoyolab save` trước.',
      });
    try {
      let roster: IRosterEntry[];
      let hsr: any;
      if (dto.target === 'genshin')
        roster = genshinRoster(
          await this.record.genshinCharacters(account, account.cookie),
        );
      else {
        hsr = await this.record.hsrCharacters(account, account.cookie);
        roster = hsrRoster(hsr);
      }
      const state: IRosterState = {
        game: dto.target,
        uid: account.game_uid,
        nickname: account.nickname,
        roster,
        filter: { page: 0 },
        hsr,
      };
      await this.cache.set(this.key(interaction.user.id), state, STATE_TTL_MS);
      return interaction.editReply(this.rosterPayload(state) as any);
    } catch (e) {
      return interaction.editReply({ content: this.failText(e) });
    }
  }

  private rosterPayload(s: IRosterState) {
    return rosterView(
      s.game,
      { nickname: s.nickname, uid: s.uid },
      s.roster,
      s.filter,
    );
  }

  private async state(userId: string) {
    return this.cache.get<IRosterState>(this.key(userId));
  }

  private expired(interaction: { reply: (o: any) => Promise<unknown> }) {
    return interaction.reply({
      content: '⌛ Danh sách đã hết hạn, gõ lại `/hoyolab characters`.',
      flags: [MessageFlags.Ephemeral],
    });
  }

  @StringSelect(ROSTER_IDS.element)
  public async onElement(
    @Context() [interaction]: StringSelectContext,
    @SelectedStrings() [value]: string[],
  ) {
    const s = await this.state(interaction.user.id);
    if (!s) return this.expired(interaction);
    s.filter = { element: value === 'all' ? undefined : value, page: 0 };
    await this.cache.set(this.key(interaction.user.id), s, STATE_TTL_MS);
    return interaction.update(this.rosterPayload(s) as any);
  }

  @Button(ROSTER_IDS.prev)
  public async onPrev(@Context() [interaction]: ButtonContext) {
    return this.turn(interaction, -1);
  }

  @Button(ROSTER_IDS.next)
  public async onNext(@Context() [interaction]: ButtonContext) {
    return this.turn(interaction, 1);
  }

  @Button(ROSTER_IDS.back)
  public async onBack(@Context() [interaction]: ButtonContext) {
    return this.turn(interaction, 0);
  }

  private async turn(interaction: ButtonContext[0], step: number) {
    const s = await this.state(interaction.user.id);
    if (!s) return this.expired(interaction);
    s.filter = { ...s.filter, page: s.filter.page + step };
    await this.cache.set(this.key(interaction.user.id), s, STATE_TTL_MS);
    return interaction.update(this.rosterPayload(s) as any);
  }

  @StringSelect(ROSTER_IDS.pick)
  public async onPick(
    @Context() [interaction]: StringSelectContext,
    @SelectedStrings() [id]: string[],
  ) {
    const s = await this.state(interaction.user.id);
    if (!s) return this.expired(interaction);
    await interaction.deferUpdate();
    try {
      const [account] = (
        await this.accounts(interaction.user.id, s.game)
      ).filter((a) => a.game_uid === s.uid);
      if (!account) throw new Error('account gone');
      let detail;
      if (s.game === 'genshin') {
        const data = await this.record.genshinCharacter(
          account,
          account.cookie,
          id,
        );
        detail = genshinDetail(data.list[0], data.property_map);
      } else {
        const c = (s.hsr?.avatar_list ?? []).find(
          (x: any) => String(x.id) === id,
        );
        if (!c) throw new Error('character not in roster');
        const [sets, weights] = await Promise.all([
          this.relicSets.get(),
          this.weights.get(id),
        ]);
        detail = hsrDetail(
          c,
          s.hsr.property_info,
          sets,
          s.hsr.recommend_property?.[id]?.recommend_relic_properties ?? [],
          weights,
        );
      }
      return interaction.editReply(
        characterView(s.game, detail, ROSTER_IDS.back) as any,
      );
    } catch (e) {
      this.logger.warn(`character ${id}: ${(e as Error)?.message}`);
      return interaction.followUp({
        content: this.failText(e),
        flags: [MessageFlags.Ephemeral],
      });
    }
  }

  @Subcommand({
    name: 'diary',
    description: 'Thu nhập tháng (Genshin / Star Rail)',
  })
  public async diary(
    @Context() [interaction]: SlashCommandContext,
    @Options() dto: HoyolabDiaryDto,
  ) {
    await interaction.deferReply();
    const now = new Date();
    const month = dto.month ?? now.getMonth() + 1;
    // A month later than now means last year's.
    const year = now.getFullYear() - (month > now.getMonth() + 1 ? 1 : 0);
    const entries = [];
    let error: unknown;
    for (const game of ['genshin', 'hsr'] as const)
      for (const a of await this.accounts(interaction.user.id, game))
        try {
          const d = await this.record.diary(a, a.cookie, year, month);
          entries.push({
            game,
            nickname: a.nickname,
            uid: a.game_uid,
            lines: diaryLines(game, d),
          });
        } catch (e) {
          error = e;
        }
    const card = diaryCard(entries, `${month}/${year}`);
    if (!card)
      return interaction.editReply({
        content: error ? this.failText(error) : '❌ Không có dữ liệu thu nhập.',
      });
    return interaction.editReply(renderCardDiscord(card) as any);
  }

  @Subcommand({
    name: 'endgame',
    description: 'Tiến độ endgame mùa này (Genshin / Star Rail)',
  })
  public async endgame(@Context() [interaction]: SlashCommandContext) {
    await interaction.deferReply();
    const entries = [];
    let error: unknown;
    for (const game of ['genshin', 'hsr'] as const)
      for (const a of await this.accounts(interaction.user.id, game))
        try {
          const modes =
            game === 'genshin'
              ? await this.record
                  .genshinEndgame(a, a.cookie)
                  .then((d) => genshinEndgame(d.abyss, d.theater, d.stygian))
              : await this.record
                  .hsrEndgame(a, a.cookie)
                  .then((d) => hsrEndgame(d.moc, d.pf, d.as));
          entries.push({
            game,
            nickname: a.nickname,
            uid: a.game_uid,
            lines: endgameLines(modes),
          });
        } catch (e) {
          error = e;
        }
    const card = endgameCard(entries, false);
    if (!card)
      return interaction.editReply({
        content: error ? this.failText(error) : '❌ Không có dữ liệu endgame.',
      });
    return interaction.editReply(renderCardDiscord(card) as any);
  }
}

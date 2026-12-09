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
import {
  HoyolabCharactersDto,
  HoyolabDiaryDto,
  HoyolabPullsDto,
} from '../dto/hoyolab.dto';
import { HoyolabService } from '../hoyolab.service';
import {
  characterView,
  IRosterEntry,
  IRosterFilter,
  ROSTER_IDS,
  rosterView,
} from '../hoyolab-characters.view';
import { renderCardDiscord } from '../hoyolab-card';
import { pullsDiscord } from '../hoyolab-pulls.view';
import {
  failText,
  HoyolabStatusService,
  TRosterGame,
} from '../hoyolab-status.service';
import { HoyolabCommandDecorator } from './decorators';

const STATE_TTL_MS = 15 * 60 * 1000;

interface IRosterState {
  game: TRosterGame;
  uid: string;
  nickname: string;
  roster: IRosterEntry[];
  filter: IRosterFilter;
  /** HSR avatar/info data (builds come with the roster). */
  hsr?: any;
}

@Injectable()
@HoyolabCommandDecorator()
export class HoyolabExtrasCommands {
  private readonly logger = new Logger(HoyolabExtrasCommands.name);

  constructor(
    private readonly hoyolabService: HoyolabService,
    private readonly status: HoyolabStatusService,
    private readonly cache: AppCacheService,
  ) {}

  private key = (userId: string) => `hoyoChar:${userId}`;

  private async accounts(userId: string, game: string) {
    return this.status.accounts(
      await this.hoyolabService.getUserInfo(userId),
      game,
    );
  }

  @Subcommand({
    name: 'status',
    description: 'Tình trạng hiện tại: điểm danh, daily, việc tuần, endgame',
  })
  public async statusCmd(@Context() [interaction]: SlashCommandContext) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    const user = await this.hoyolabService.getUserInfo(interaction.user.id);
    if (!user)
      return interaction.editReply({
        content: '❌ Chưa có tài khoản, lưu cookie bằng `/hoyolab save` trước.',
      });
    try {
      const card = await this.status.card(user);
      if (!card)
        return interaction.editReply({
          content: '❌ Không có tài khoản game.',
        });
      return interaction.editReply(renderCardDiscord(card) as any);
    } catch (e) {
      this.logger.warn(`status: ${(e as Error)?.message}`);
      return interaction.editReply({ content: failText(e) });
    }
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
      const { roster, hsr } = await this.status.roster(account, dto.target);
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
      return interaction.editReply({ content: failText(e) });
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
      const detail = await this.status.detail(account, s.game, id, s.hsr);
      return interaction.editReply(
        characterView(s.game, detail, ROSTER_IDS.back) as any,
      );
    } catch (e) {
      this.logger.warn(`character ${id}: ${(e as Error)?.message}`);
      return interaction.followUp({
        content: failText(e),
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
    const { card, error } = await this.status.diary(
      await this.hoyolabService.getUserInfo(interaction.user.id),
      dto.month,
    );
    if (!card) return interaction.editReply({ content: error! });
    return interaction.editReply(renderCardDiscord(card) as any);
  }

  @Subcommand({
    name: 'endgame',
    description: 'Tiến độ endgame mùa này (Genshin / Star Rail)',
  })
  public async endgame(@Context() [interaction]: SlashCommandContext) {
    await interaction.deferReply();
    const { card, error } = await this.status.endgame(
      await this.hoyolabService.getUserInfo(interaction.user.id),
    );
    if (!card) return interaction.editReply({ content: error! });
    return interaction.editReply(renderCardDiscord(card) as any);
  }

  @Subcommand({
    name: 'roll',
    description: 'Pity, tỉ lệ 50/50 và 5★ gần đây (Genshin / Star Rail / ZZZ)',
  })
  public async pulls(
    @Context() [interaction]: SlashCommandContext,
    @Options() dto: HoyolabPullsDto,
  ) {
    await interaction.deferReply();
    const { views, card, notice, error } = await this.status.pulls(
      await this.hoyolabService.getUserInfo(interaction.user.id),
      dto.target,
    );
    if (!card) return interaction.editReply({ content: error! });
    // One message per account: Components V2 caps text per message.
    for (const [i, v] of views.entries()) {
      const body = pullsDiscord(
        [v],
        i === views.length - 1 ? notice : undefined,
        i === 0,
      ) as any;
      if (i === 0) await interaction.editReply(body);
      else await interaction.followUp(body);
    }
  }
}

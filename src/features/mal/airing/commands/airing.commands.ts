import { Injectable } from '@nestjs/common';
import { MessageFlags, PermissionFlagsBits } from 'discord.js';
import type { SlashCommandContext } from 'necord';
import {
  BooleanOption,
  Context,
  createCommandGroupDecorator,
  IntegerOption,
  Options,
  StringOption,
  Subcommand,
} from 'necord';
import { toV2 } from '../../../../shared/components-v2';
import { GUILD_AND_DM } from '../../../../shared/utils';
import { AnilistClient } from '../anilist.client';
import { AnilistMedia, mediaTitle } from '../anilist.types';
import { followedListEmbed, scheduleEmbed, showLinks } from '../airing.embeds';
import { buildSchedule, isAiring } from '../airing.logic';
import { AiringService, AiringTarget } from '../airing.service';

export const AnimeAiringDecorator = createCommandGroupDecorator({
  name: 'anime',
  contexts: GUILD_AND_DM,
  description: 'Anime airing alerts (AniList)',
});

class QueryDto {
  @StringOption({
    name: 'anime',
    description: 'Tên anime hoặc MAL id',
    required: true,
  })
  query: string;

  @BooleanOption({
    name: 'channel',
    description: 'Áp dụng cho kênh này thay vì DM (cần Manage Channels)',
    required: false,
  })
  channel?: boolean;
}

class ChannelDto {
  @BooleanOption({
    name: 'channel',
    description: 'Xem của kênh này thay vì của bạn',
    required: false,
  })
  channel?: boolean;
}

class ScheduleDto extends ChannelDto {
  @StringOption({
    name: 'range',
    description: 'Khoảng thời gian',
    required: false,
    choices: [
      { name: '24 giờ tới', value: 'day' },
      { name: '7 ngày tới', value: 'week' },
    ],
  })
  range?: 'day' | 'week';
}

class DelayDto {
  @IntegerOption({
    name: 'minutes',
    description: 'Số phút chờ sau giờ chiếu ở Nhật (0–1440)',
    required: true,
    min_value: 0,
    max_value: 1440,
  })
  minutes: number;
}

class ImportDto {
  @StringOption({
    name: 'username',
    description: 'Tên người dùng AniList (danh sách Watching + Planning)',
    required: true,
  })
  username: string;
}

const nowSec = () => Math.floor(Date.now() / 1000);

@Injectable()
@AnimeAiringDecorator()
export class AiringCommands {
  constructor(
    private readonly airing: AiringService,
    private readonly anilist: AnilistClient,
  ) {}

  /** Null (and a reply) when a channel target is not allowed here. */
  private async target(
    interaction: SlashCommandContext[0],
    channel?: boolean,
    needsPermission = true,
  ): Promise<AiringTarget | null> {
    if (!channel) {
      return {
        kind: 'user',
        id: interaction.user.id,
        addedBy: interaction.user.id,
      };
    }
    if (
      !interaction.inGuild() ||
      (needsPermission &&
        !interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels))
    ) {
      await interaction.editReply(
        '❌ Cần dùng trong server và có quyền Manage Channels.',
      );
      return null;
    }
    return {
      kind: 'channel',
      id: interaction.channelId,
      addedBy: interaction.user.id,
    };
  }

  private async resolve(query: string): Promise<AnilistMedia | null> {
    const q = query.trim();
    if (/^\d+$/.test(q)) return this.anilist.byMalId(Number(q));
    const results = await this.anilist.search(q);
    return results.find(isAiring) ?? results[0] ?? null;
  }

  @Subcommand({
    name: 'follow',
    description: 'Nhận thông báo khi anime ra tập mới',
  })
  async follow(
    @Context() [interaction]: SlashCommandContext,
    @Options() dto: QueryDto,
  ) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    const target = await this.target(interaction, dto.channel);
    if (!target) return;
    const media = await this.resolve(dto.query);
    if (!media) {
      return interaction.editReply(`❌ Không tìm thấy anime \`${dto.query}\`.`);
    }
    if (!isAiring(media)) {
      return interaction.editReply(
        `❌ **${mediaTitle(media)}** không còn chiếu (${media.status}).`,
      );
    }
    const added = await this.airing.follow(media, target);
    const next = media.nextAiringEpisode
      ? `\nTập ${media.nextAiringEpisode.episode}: <t:${media.nextAiringEpisode.airingAt}:F> (<t:${media.nextAiringEpisode.airingAt}:R>)`
      : '\nChưa có lịch tập tiếp theo.';
    const show = { siteUrl: media.siteUrl, idMal: media.idMal };
    return interaction.editReply(
      added
        ? `✅ ${target.kind === 'channel' ? 'Kênh này' : 'Bạn'} đang theo dõi **${mediaTitle(media)}**.${next}\n${showLinks(show)}`
        : `ℹ️ Đã theo dõi **${mediaTitle(media)}** từ trước.${next}`,
    );
  }

  @Subcommand({ name: 'unfollow', description: 'Bỏ theo dõi một anime' })
  async unfollow(
    @Context() [interaction]: SlashCommandContext,
    @Options() dto: QueryDto,
  ) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    const target = await this.target(interaction, dto.channel);
    if (!target) return;
    const followed = await this.airing.findFollowed(target);
    const q = dto.query.trim().toLowerCase();
    const show =
      followed.find(
        (s) => String(s.idMal) === q || String(s.anilistId) === q,
      ) ?? followed.find((s) => s.title.toLowerCase().includes(q));
    if (!show) {
      return interaction.editReply(
        `❌ Không có anime nào khớp \`${dto.query}\` trong danh sách theo dõi.`,
      );
    }
    await this.airing.unfollow(show.anilistId, target);
    return interaction.editReply(`✅ Đã bỏ theo dõi **${show.title}**.`);
  }

  @Subcommand({
    name: 'list',
    description: 'Anime đang theo dõi, tập tiếp theo và đếm ngược',
  })
  async list(
    @Context() [interaction]: SlashCommandContext,
    @Options() dto: ChannelDto,
  ) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    const target = await this.target(interaction, dto.channel, false);
    if (!target) return;
    const shows = await this.airing.findFollowed(target);
    return interaction.editReply(
      toV2({ embeds: [followedListEmbed(shows, nowSec())] }) as any,
    );
  }

  @Subcommand({
    name: 'schedule',
    description: 'Lịch chiếu 24 giờ / 7 ngày tới của anime đang theo dõi',
  })
  async schedule(
    @Context() [interaction]: SlashCommandContext,
    @Options() dto: ScheduleDto,
  ) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    const target = await this.target(interaction, dto.channel, false);
    if (!target) return;
    const week = dto.range === 'week';
    const shows = await this.airing.findFollowed(target);
    const entries = buildSchedule(shows, nowSec(), (week ? 7 : 1) * 24 * 3600);
    return interaction.editReply(
      toV2({
        embeds: [scheduleEmbed(entries, week ? '7 ngày tới' : '24 giờ tới')],
      }) as any,
    );
  }

  @Subcommand({
    name: 'delay',
    description: 'Hoãn thông báo DM X phút sau giờ chiếu (chờ bản sub)',
  })
  async delay(
    @Context() [interaction]: SlashCommandContext,
    @Options() dto: DelayDto,
  ) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    const n = await this.airing.setDelay(interaction.user.id, dto.minutes);
    return interaction.editReply(
      n
        ? `✅ Thông báo của bạn sẽ đến sau giờ chiếu ${dto.minutes} phút (${n} anime).`
        : 'ℹ️ Bạn chưa theo dõi anime nào: theo dõi trước rồi đặt delay.',
    );
  }

  @Subcommand({
    name: 'import',
    description: 'Theo dõi các anime đang chiếu trong danh sách AniList',
  })
  async import(
    @Context() [interaction]: SlashCommandContext,
    @Options() dto: ImportDto,
  ) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    let list: AnilistMedia[];
    try {
      list = await this.anilist.watching(dto.username.trim());
    } catch (err: any) {
      const status = err?.response?.status;
      return interaction.editReply(
        status === 404
          ? `❌ Không tìm thấy user AniList \`${dto.username}\` (hoặc danh sách bị ẩn).`
          : '❌ AniList đang lỗi, thử lại sau.',
      );
    }
    const airing = list.filter(isAiring);
    const target: AiringTarget = {
      kind: 'user',
      id: interaction.user.id,
      addedBy: interaction.user.id,
    };
    const added: string[] = [];
    for (const media of airing) {
      if (await this.airing.follow(media, target))
        added.push(mediaTitle(media));
    }
    return interaction.editReply(
      `✅ ${airing.length} anime đang chiếu trong danh sách, thêm mới ${added.length}.` +
        (added.length
          ? `\n${added.map((t) => `• ${t}`).join('\n')}`.slice(0, 1800)
          : ''),
    );
  }
}

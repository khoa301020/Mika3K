import { MalCommandDecorator } from './decorators';
import { Injectable } from '@nestjs/common';
import type { ButtonInteraction } from 'discord.js';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageActionRowComponentBuilder,
  MessageFlags,
} from 'discord.js';
import type { SlashCommandContext } from 'necord';
import { Button, Context, Options, Subcommand } from 'necord';
import { ChartService } from '../../../shared/chart';
import { PaginationService } from '../../../shared/pagination';
import { sortArray, splitToChunks } from '../../../shared/utils';
import { AnimeSearchDto, GenresDto, SeasonDto } from '../dto';
import {
  recommendationsEmbed,
  relationsEmbed,
  streamingEmbed,
} from '../mal.links';
import * as C from '../mal.constants';
import { MalEmbeds } from '../mal.embeds';
import { MalService } from '../mal.service';
import type {
  IAnime,
  IAnimeCharacter,
  IAnimeEpisode,
  IAnimeStaff,
  IGenre,
} from '../mal.types';
import { toV2 } from '../../../shared/components-v2';

// The entity ID travels in the customId (`name/<id>`) so the buttons
// also work on components-v2 messages, which have no embed to parse.
// Messages sent before this change use the bare name: fall back to the embed.
function animeRow(malId: number, isDisable = false, hasManyEpisode = false) {
  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setLabel('👤 Characters')
      .setStyle(ButtonStyle.Primary)
      .setCustomId(`animeCharacters/${malId}`)
      .setDisabled(isDisable),
    new ButtonBuilder()
      .setLabel('🎞 Episodes')
      .setStyle(ButtonStyle.Primary)
      .setCustomId(`animeEpisodes/${malId}`)
      .setDisabled(isDisable || !hasManyEpisode),
    new ButtonBuilder()
      .setLabel('🎼 Themes')
      .setStyle(ButtonStyle.Primary)
      .setCustomId(`animeThemes/${malId}`)
      .setDisabled(isDisable),
    new ButtonBuilder()
      .setLabel('📊 Statistics')
      .setStyle(ButtonStyle.Primary)
      .setCustomId(`animeStatistics/${malId}`)
      .setDisabled(isDisable),
    new ButtonBuilder()
      .setLabel('👥 Staff')
      .setStyle(ButtonStyle.Primary)
      .setCustomId(`animeStaff/${malId}`)
      .setDisabled(isDisable),
  );
}

/** Second row: Discord allows 5 buttons per row. */
function animeLinksRow(malId: number, isDisable = false) {
  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setLabel('🔗 Relations')
      .setStyle(ButtonStyle.Secondary)
      .setCustomId(`animeRelations/${malId}`)
      .setDisabled(isDisable),
    new ButtonBuilder()
      .setLabel('📡 Streaming')
      .setStyle(ButtonStyle.Secondary)
      .setCustomId(`animeStreaming/${malId}`)
      .setDisabled(isDisable),
    new ButtonBuilder()
      .setLabel('💡 Recommendations')
      .setStyle(ButtonStyle.Secondary)
      .setCustomId(`animeRecommendations/${malId}`)
      .setDisabled(isDisable),
  );
}

function animePages(
  embeds: MalEmbeds,
  list: IAnime[],
  user: ButtonInteraction['user'],
) {
  return list.map((anime, i) => ({
    embeds: [embeds.anime(anime, user, i + 1, list.length)],
    components: [
      animeRow(anime.mal_id, !anime.approved, anime.episodes > 1),
      animeLinksRow(anime.mal_id, !anime.approved),
    ],
  }));
}

@Injectable()
@MalCommandDecorator({ name: 'anime', description: 'Anime commands' })
export class AnimeCommands {
  constructor(
    private readonly malService: MalService,
    private readonly malEmbeds: MalEmbeds,
    private readonly paginationService: PaginationService,
    private readonly chartService: ChartService,
  ) {}

  private async extractEntityIdFromEmbed(
    interaction: ButtonInteraction,
  ): Promise<{ malId: string | undefined; isEphemeral: boolean }> {
    const isEphemeral = interaction.message.flags.has(MessageFlags.Ephemeral);
    await interaction.deferReply({
      flags: isEphemeral ? [MessageFlags.Ephemeral] : [],
    });
    const malId =
      interaction.customId.split('/')[1] ??
      interaction.message.embeds[0]?.data?.title?.match(C.REGEX_GET_ID)?.[1];
    if (!malId) {
      await interaction.editReply({ content: '❌ Could not extract ID.' });
    }
    return { malId, isEphemeral };
  }

  @Subcommand({ name: 'search', description: 'Search MAL anime' })
  async animeSearch(
    @Context() [interaction]: SlashCommandContext,
    @Options() dto: AnimeSearchDto,
  ) {
    await interaction.deferReply({
      flags: !dto.display ? [MessageFlags.Ephemeral] : [],
    });
    const params: Record<string, any> = { sfw: dto.sfw ?? true };
    if (dto.q) params.q = dto.q;
    if (dto.type) params.type = dto.type;
    if (dto.status) params.status = dto.status;
    if (dto.order_by) params.order_by = dto.order_by;
    if (dto.sort) params.sort = dto.sort;
    if (dto.genres) params.genres = dto.genres;
    if (dto.min_score) params.min_score = dto.min_score;
    if (dto.max_score) params.max_score = dto.max_score;

    try {
      const res = await this.malService.animeSearch(
        new URLSearchParams(params).toString(),
      );
      if (!res.data || res.data.length === 0) {
        return interaction.editReply({ content: '❌ No anime found.' });
      }
      const pages = animePages(this.malEmbeds, res.data, interaction.user);
      return this.paginationService.paginate(interaction, pages, {
        layout: 'v2',
        ephemeral: !dto.display,
      });
    } catch (err: any) {
      return interaction.editReply({ content: `❌ ${err.message}` });
    }
  }

  @Subcommand({ name: 'genres', description: 'Get MAL anime genres' })
  async animeGenres(
    @Context() [interaction]: SlashCommandContext,
    @Options() dto: GenresDto,
  ) {
    await interaction.deferReply({
      flags: !dto.display ? [MessageFlags.Ephemeral] : [],
    });
    try {
      const res = await this.malService.animeGenres(
        dto.filter ? `filter=${dto.filter}` : '',
      );
      if (!res.data || res.data.length === 0)
        return interaction.editReply({ content: '❌ No genres found.' });
      const genres: IGenre[] = sortArray.desc(res.data, 'count');
      const chunks = splitToChunks(genres, C.GENRES_PER_PAGE);
      const pages = chunks.map((chunk: IGenre[], i: number) => ({
        embeds: [
          this.malEmbeds.genres(chunk, interaction.user, i + 1, chunks.length),
        ],
      }));
      return this.paginationService.paginate(interaction, pages, {
        layout: 'v2',
        ephemeral: !dto.display,
      });
    } catch (err: any) {
      return interaction.editReply({ content: `❌ ${err.message}` });
    }
  }

  @Subcommand({
    name: 'season',
    description: 'Anime theo mùa (mặc định: mùa hiện tại)',
  })
  async animeSeason(
    @Context() [interaction]: SlashCommandContext,
    @Options() dto: SeasonDto,
  ) {
    await interaction.deferReply({
      flags: !dto.display ? [MessageFlags.Ephemeral] : [],
    });
    const season = dto.season ?? 'now';
    let path: string;
    if (season === 'now' || season === 'upcoming') {
      path = season;
    } else {
      const now = new Date();
      path = `${dto.year ?? now.getUTCFullYear()}/${season}`;
    }
    const params: Record<string, string> = { sfw: 'true', limit: '25' };
    if (dto.type) params.filter = dto.type;
    try {
      const res = await this.malService.season(
        path,
        new URLSearchParams(params).toString(),
      );
      if (!res.data || res.data.length === 0) {
        return interaction.editReply({ content: '❌ Không có anime nào.' });
      }
      // Tenrai already sorts by members; keep it stable if that changes.
      const list = (res.data as IAnime[])
        .slice()
        .sort((a, b) => (b.members ?? 0) - (a.members ?? 0));
      const pages = animePages(this.malEmbeds, list, interaction.user);
      return this.paginationService.paginate(interaction, pages, {
        layout: 'v2',
        ephemeral: !dto.display,
      });
    } catch (err: any) {
      return interaction.editReply({ content: `❌ ${err.message}` });
    }
  }

  // --- Anime Button Handlers ---

  @Button('animeRelations{/:id}')
  async animeRelationsBtn(@Context() [interaction]: [ButtonInteraction]) {
    const { malId } = await this.extractEntityIdFromEmbed(interaction);
    if (!malId) return;
    try {
      const res = await this.malService.relations('anime', malId);
      if (!res.data?.length)
        return interaction.editReply({ content: '❌ No relations.' });
      return interaction.editReply(
        toV2({
          embeds: [relationsEmbed(res.data, 'anime', malId, interaction.user)],
        }),
      );
    } catch (err: any) {
      return interaction.editReply({ content: `❌ ${err.message}` });
    }
  }

  @Button('animeStreaming{/:id}')
  async animeStreamingBtn(@Context() [interaction]: [ButtonInteraction]) {
    const { malId } = await this.extractEntityIdFromEmbed(interaction);
    if (!malId) return;
    try {
      const res = await this.malService.animeStreaming(malId);
      if (!res.data?.length)
        return interaction.editReply({
          content: '❌ MAL chưa có link xem cho anime này.',
        });
      return interaction.editReply(
        toV2({ embeds: [streamingEmbed(res.data, malId, interaction.user)] }),
      );
    } catch (err: any) {
      return interaction.editReply({ content: `❌ ${err.message}` });
    }
  }

  @Button('animeRecommendations{/:id}')
  async animeRecommendationsBtn(@Context() [interaction]: [ButtonInteraction]) {
    const { malId } = await this.extractEntityIdFromEmbed(interaction);
    if (!malId) return;
    try {
      const res = await this.malService.recommendations('anime', malId);
      if (!res.data?.length)
        return interaction.editReply({ content: '❌ No recommendations.' });
      return interaction.editReply(
        toV2({
          embeds: [
            recommendationsEmbed(res.data, 'anime', malId, interaction.user),
          ],
        }),
      );
    } catch (err: any) {
      return interaction.editReply({ content: `❌ ${err.message}` });
    }
  }

  @Button('animeCharacters{/:id}')
  async animeCharactersBtn(@Context() [interaction]: [ButtonInteraction]) {
    const { malId, isEphemeral } =
      await this.extractEntityIdFromEmbed(interaction);
    if (!malId) return;
    try {
      const res = await this.malService.animeCharacters(malId);
      if (!res.data || res.data.length === 0)
        return interaction.editReply({ content: '❌ No characters.' });
      const pages = res.data.map((ch: IAnimeCharacter, i: number) => {
        ch.anime_mal_id = parseInt(malId);
        return {
          embeds: [
            this.malEmbeds.animeCharacter(
              ch,
              interaction.user,
              i + 1,
              res.data.length,
            ),
          ],
        };
      });
      return this.paginationService.paginate(interaction, pages, {
        layout: 'v2',
        ephemeral: isEphemeral,
      });
    } catch (err: any) {
      return interaction.editReply({ content: `❌ ${err.message}` });
    }
  }

  @Button('animeEpisodes{/:id}')
  async animeEpisodesBtn(@Context() [interaction]: [ButtonInteraction]) {
    const { malId, isEphemeral } =
      await this.extractEntityIdFromEmbed(interaction);
    if (!malId) return;
    try {
      const episodes: IAnimeEpisode[] =
        await this.malService.animeEpisodes(malId);
      if (episodes.length === 0)
        return interaction.editReply({ content: '❌ No episodes.' });
      const chunks = splitToChunks(episodes, C.EPISODES_PER_PAGE);
      const pages = chunks.map((chunk: IAnimeEpisode[], i: number) => ({
        embeds: [
          this.malEmbeds.animeEpisodes(
            chunk,
            interaction.user,
            i + 1,
            chunks.length,
          ),
        ],
      }));
      return this.paginationService.paginate(interaction, pages, {
        layout: 'v2',
        ephemeral: isEphemeral,
      });
    } catch (err: any) {
      return interaction.editReply({ content: `❌ ${err.message}` });
    }
  }

  @Button('animeThemes{/:id}')
  async animeThemesBtn(@Context() [interaction]: [ButtonInteraction]) {
    const { malId } = await this.extractEntityIdFromEmbed(interaction);
    if (!malId) return;
    try {
      const res = await this.malService.animeThemes(malId);
      const themes = res.data;
      if (themes.openings.length === 0 && themes.endings.length === 0)
        return interaction.editReply({ content: '❌ No themes.' });
      themes.anime_mal_id = parseInt(malId);
      return interaction.editReply(
        toV2({
          embeds: [this.malEmbeds.animeTheme(themes, interaction.user)],
        }),
      );
    } catch (err: any) {
      return interaction.editReply({ content: `❌ ${err.message}` });
    }
  }

  @Button('animeStaff{/:id}')
  async animeStaffBtn(@Context() [interaction]: [ButtonInteraction]) {
    const { malId, isEphemeral } =
      await this.extractEntityIdFromEmbed(interaction);
    if (!malId) return;
    try {
      const res = await this.malService.animeStaff(malId);
      if (!res.data || res.data.length === 0)
        return interaction.editReply({ content: '❌ No staff.' });
      const pages = res.data.map((staff: IAnimeStaff, i: number) => ({
        embeds: [
          this.malEmbeds.animeStaff(
            staff,
            interaction.user,
            i + 1,
            res.data.length,
          ),
        ],
      }));
      return this.paginationService.paginate(interaction, pages, {
        layout: 'v2',
        ephemeral: isEphemeral,
      });
    } catch (err: any) {
      return interaction.editReply({ content: `❌ ${err.message}` });
    }
  }

  @Button('animeStatistics{/:id}')
  async animeStatisticsBtn(@Context() [interaction]: [ButtonInteraction]) {
    const { malId } = await this.extractEntityIdFromEmbed(interaction);
    if (!malId) return;
    try {
      const res = await this.malService.animeStatistics(malId);
      const stats = res.data;
      const overAllStat = {
        watching: stats.watching,
        completed: stats.completed,
        on_hold: stats.on_hold,
        dropped: stats.dropped,
        plan_to_watch: stats.plan_to_watch,
        total: stats.total,
      };
      const chart = this.chartService.create(
        {
          type: 'doughnut',
          data: {
            labels: stats.scores.map((s: any) => s.score),
            datasets: [{ data: stats.scores.map((s: any) => s.votes) }],
          },
        },
        800,
        400,
      );
      return interaction.editReply(
        toV2({
          embeds: [
            this.malEmbeds.animeStatistics(
              { overAllStat, chart, mal_id: malId },
              interaction.user,
            ),
          ],
        }),
      );
    } catch (err: any) {
      return interaction.editReply({ content: `❌ ${err.message}` });
    }
  }
}

import { BuruakaCommandDecorator } from './decorators';
import { Injectable } from '@nestjs/common';
import type { SlashCommandContext } from 'necord';
import { Context, Options, Subcommand } from 'necord';
import { AppCacheService } from '../../../shared/cache';
import { BaEmbeds } from '../ba.embeds';
import { BaService } from '../ba.service';
import { ServerStatusDto } from '../dto';
import type { CurrentGacha, CurrentRaid, IConfig } from '../types/config';
import { toV2 } from '../../../shared/components-v2';

@Injectable()
@BuruakaCommandDecorator()
export class ServerStatusCommands {
  constructor(
    private readonly baService: BaService,
    private readonly baEmbeds: BaEmbeds,
    private readonly cacheService: AppCacheService,
  ) {}

  @Subcommand({
    name: 'ba-server',
    description: "Get Blue Archive server's status",
  })
  async serverStatus(
    @Context() [interaction]: SlashCommandContext,
    @Options() dto: ServerStatusDto,
  ) {
    await interaction.deferReply();
    const config = await this.cacheService.get<IConfig>('BA_Common');
    if (!config)
      return interaction.editReply({ content: '❌ Cache not found.' });

    const region = config.Regions[dto.regionId];
    region.studentsCount = await this.baService.getStudentCount(dto.regionId);
    region.raidsCount = await this.baService.getRaidCount(dto.regionId);
    region.eventsCount = region.Events?.length ?? 0;
    region.rerunEventsCount = (region.Events ?? []).filter((e: number) =>
      /^10/.test(e.toString()),
    ).length;
    region.incomingBirthdayStudents =
      await this.baService.getStudentHasBirthdayNextWeek(dto.regionId);

    // Attach each current raid's data so the embed can show its name.
    await Promise.all(
      (region.CurrentRaid ?? []).map(
        async (r: CurrentRaid & { info?: any }) => {
          r.info = await this.baService.getCurrentRaidInfo(r);
        },
      ),
    );

    const gachaPromises: Promise<any>[] = [];
    (region.CurrentGacha ?? []).forEach(
      (gacha: CurrentGacha, i: number, arr: any) => {
        gachaPromises.push(
          this.baService
            .getStudentByIds(gacha.characters as any)
            .then((students) => {
              if (students.length > 0) arr[i].characters = students;
            }),
        );
      },
    );
    await Promise.all(gachaPromises);

    return interaction.editReply(
      toV2({
        embeds: [await this.baEmbeds.server(region, interaction.user)],
      }),
    );
  }
}

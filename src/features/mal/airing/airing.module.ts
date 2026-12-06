import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AppHttpModule } from '../../../shared/http';
import { AnilistClient } from './anilist.client';
import { AiringCommands } from './commands/airing.commands';
import { AiringCron } from './airing.cron';
import { AiringAnime, AiringAnimeSchema } from './airing.schema';
import { AiringService } from './airing.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: AiringAnime.name, schema: AiringAnimeSchema },
    ]),
    AppHttpModule,
  ],
  providers: [AnilistClient, AiringService, AiringCron, AiringCommands],
  exports: [AiringService, AnilistClient],
})
export class AiringModule {}

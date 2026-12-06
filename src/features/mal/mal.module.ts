import { Module } from '@nestjs/common';
import { ChartModule } from '../../shared/chart';
import { AiringModule } from './airing/airing.module';
import { MalCommandProviders } from './commands';
import { MalEmbeds } from './mal.embeds';
import { MalService } from './mal.service';

@Module({
  imports: [ChartModule, AiringModule],
  providers: [MalService, MalEmbeds, ...MalCommandProviders],
  exports: [MalService],
})
export class MalModule {}

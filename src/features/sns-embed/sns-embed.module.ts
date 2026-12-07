import { Module } from '@nestjs/common';
import { SnsEmbedEvents } from './sns-embed.events';
import { SnsEmbedService } from './sns-embed.service';
import { SnsEmbedTelegramHandler } from './sns-embed.telegram';
import { AppHttpModule } from '../../shared/http';

@Module({
  imports: [AppHttpModule],
  providers: [SnsEmbedEvents, SnsEmbedService, SnsEmbedTelegramHandler],
  exports: [SnsEmbedService],
})
export class SnsEmbedModule {}

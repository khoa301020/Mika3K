import { Module } from '@nestjs/common';
import { PixivEvents } from './pixiv.events';
import { AppHttpModule } from '../../shared/http';
import { SnsEmbedModule } from '../sns-embed/sns-embed.module';

@Module({
  imports: [AppHttpModule, SnsEmbedModule],
  providers: [PixivEvents],
})
export class PixivModule {}

import { Module } from '@nestjs/common';
import { AppCacheModule } from '../../shared/cache';
import { AppHttpModule } from '../../shared/http';
import { NotifyChannelModule } from '../../shared/notify-channel';
import { SnsEmbedModule } from '../sns-embed/sns-embed.module';
import { NHentaiCommandProviders } from './commands';
import { NHentaiEvents } from './nhentai.events';
import { NHentaiTelegramHandler } from './nhentai.telegram';
import { NHentaiService } from './nhentai.service';

@Module({
  imports: [AppHttpModule, AppCacheModule, NotifyChannelModule, SnsEmbedModule],
  providers: [
    NHentaiService,
    NHentaiEvents,
    NHentaiTelegramHandler,
    ...NHentaiCommandProviders,
  ],
  exports: [NHentaiService],
})
export class NHentaiModule {}

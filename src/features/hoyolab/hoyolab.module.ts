import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AppCacheModule } from '../../shared/cache';
import { AppHttpModule } from '../../shared/http';
import { HoyolabCommandProviders } from './commands';
import { HoYoLABConstants } from './hoyolab.constants';
import { HoyolabCron } from './hoyolab.cron';
import { HoyolabEmbeds } from './hoyolab.embeds';
import { Hoyolab, HoyolabSchema } from './hoyolab.schema';
import { HoyolabService } from './hoyolab.service';
import { HoyolabAuthService } from './hoyolab-auth.service';
import { HoyolabNotifier } from './hoyolab.notifier';
import { HoyolabTelegramHandler } from './hoyolab.telegram';
import { HoyolabCaptchaController } from './hoyolab-captcha.controller';
import { HoyolabPreviewScenarios } from './hoyolab-preview.scenarios';
import { HsrRelicSets } from './hoyolab-relic-sets.service';
import { HsrScoringWeights } from './hoyolab-hsr-weights.service';
import { HoyolabRecordService } from './hoyolab-record.service';
import { HoyolabExtrasCron } from './hoyolab-extras.cron';
import { HoyolabEmojiService } from './hoyolab-emoji.service';
import { HoyolabStatusService } from './hoyolab-status.service';
import { HoyolabPullsService } from './hoyolab-pulls.service';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: Hoyolab.name, schema: HoyolabSchema }]),
    AppHttpModule,
    AppCacheModule,
  ],
  controllers: [HoyolabCaptchaController],
  providers: [
    HoyolabService,
    HoyolabAuthService,
    HoyolabEmbeds,
    HoyolabCron,
    HoyolabNotifier,
    HoyolabTelegramHandler,
    HoyolabPreviewScenarios,
    HsrRelicSets,
    HsrScoringWeights,
    HoyolabRecordService,
    HoyolabExtrasCron,
    HoyolabEmojiService,
    HoyolabStatusService,
    HoyolabPullsService,
    HoYoLABConstants,
    ...HoyolabCommandProviders,
  ],
  exports: [HoyolabService],
})
export class HoyolabModule {}

import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AutoEmbedCommands } from './auto-embed.commands';
import {
  AutoEmbedSetting,
  AutoEmbedSettingSchema,
  AutoEmbedSettingsService,
} from './auto-embed.settings';
import { SnsEmbedEvents } from './sns-embed.events';
import { SnsEmbedService } from './sns-embed.service';
import { SnsEmbedTelegramHandler } from './sns-embed.telegram';
import {
  SnsTelegramSettings,
  SnsTelegramSettingsSchema,
  SnsTelegramSettingsService,
} from './sns-embed.telegram-settings';
import { AppHttpModule } from '../../shared/http';

@Module({
  imports: [
    AppHttpModule,
    MongooseModule.forFeature([
      { name: SnsTelegramSettings.name, schema: SnsTelegramSettingsSchema },
      { name: AutoEmbedSetting.name, schema: AutoEmbedSettingSchema },
    ]),
  ],
  providers: [
    AutoEmbedCommands,
    AutoEmbedSettingsService,
    SnsEmbedEvents,
    SnsEmbedService,
    SnsEmbedTelegramHandler,
    SnsTelegramSettingsService,
  ],
  exports: [
    AutoEmbedSettingsService,
    SnsEmbedService,
    SnsTelegramSettingsService,
  ],
})
export class SnsEmbedModule {}

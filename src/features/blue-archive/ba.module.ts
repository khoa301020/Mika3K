import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { NotifyChannelModule } from '../../shared/notify-channel';
import { BaCronService } from './ba.cron';
import { BaReminderService } from './ba-reminder.service';
import {
  BaReminderSent,
  BaReminderSentSchema,
  BaReminderSub,
  BaReminderSubSchema,
} from './ba-reminder.schema';
import { BaEmbeds } from './ba.embeds';
import { BaService } from './ba.service';
import { BaCommandProviders } from './commands';

@Module({
  imports: [
    // Separate Mongoose connection for SchaleDB
    MongooseModule.forRootAsync({
      connectionName: 'ba',
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => ({
        uri: configService.get<string>('MONGO_URI_BA'),
      }),
      inject: [ConfigService],
    }),
    NotifyChannelModule,
    MongooseModule.forFeature([
      { name: BaReminderSub.name, schema: BaReminderSubSchema },
      { name: BaReminderSent.name, schema: BaReminderSentSchema },
    ]),
  ],
  providers: [
    BaService,
    BaEmbeds,
    BaCronService,
    BaReminderService,
    ...BaCommandProviders,
  ],
  exports: [BaService],
})
export class BlueArchiveModule {}

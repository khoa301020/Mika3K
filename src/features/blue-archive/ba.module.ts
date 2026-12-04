import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { NotifyChannelModule } from '../../shared/notify-channel';
import { BaCronService } from './ba.cron';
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
  ],
  providers: [BaService, BaEmbeds, BaCronService, ...BaCommandProviders],
  exports: [BaService],
})
export class BlueArchiveModule {}

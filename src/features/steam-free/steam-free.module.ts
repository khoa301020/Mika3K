import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AppHttpModule } from '../../shared/http';
import { NotifyChannelModule } from '../../shared/notify-channel';
import { SteamFreeCommands } from './commands/steam-free.commands';
import { SteamFreeOffer, SteamFreeOfferSchema } from './steam-free.schema';
import { SteamFreeService } from './steam-free.service';
import { SteamFreeSource } from './steam-free.source';
import { SteamFreeTelegramHandler } from './steam-free.telegram';

@Module({
  imports: [
    AppHttpModule,
    NotifyChannelModule,
    MongooseModule.forFeature([
      { name: SteamFreeOffer.name, schema: SteamFreeOfferSchema },
    ]),
  ],
  providers: [
    SteamFreeSource,
    SteamFreeService,
    SteamFreeCommands,
    SteamFreeTelegramHandler,
  ],
})
export class SteamFreeModule {}

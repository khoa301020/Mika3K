import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { TelegramService } from './telegram.service';
import { TelegramGroup, TelegramGroupSchema } from './telegram-group.schema';
import { TelegramUser, TelegramUserSchema } from './telegram-user.schema';

@Global()
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: TelegramUser.name, schema: TelegramUserSchema },
      { name: TelegramGroup.name, schema: TelegramGroupSchema },
    ]),
  ],
  providers: [TelegramService],
  exports: [TelegramService],
})
export class TelegramModule {}

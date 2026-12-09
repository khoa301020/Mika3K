import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ReminderCommands } from './reminder.commands';
import { Reminder, ReminderSchema } from './reminder.schema';
import { ReminderService } from './reminder.service';
import { ReminderTelegram } from './reminder.telegram';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Reminder.name, schema: ReminderSchema },
    ]),
  ],
  providers: [ReminderService, ReminderCommands, ReminderTelegram],
})
export class ReminderModule {}

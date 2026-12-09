import { NotifyCommands } from './notify.commands';
import { RaidCommands } from './raid.commands';
import { RemindCommands } from './remind.commands';
import { ServerStatusCommands } from './serverstatus.commands';
import { StudentCommands } from './student.commands';

export {
  NotifyCommands,
  RaidCommands,
  RemindCommands,
  ServerStatusCommands,
  StudentCommands,
};

export const BaCommandProviders = [
  StudentCommands,
  RaidCommands,
  ServerStatusCommands,
  NotifyCommands,
  RemindCommands,
];

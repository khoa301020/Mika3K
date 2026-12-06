import { LinkCommands } from './link.commands';
import { SilentCommands } from './silent.commands';
import { TrackEditCommands } from './track-edit.commands';
import { TrackCommands } from './track.commands';
import { UntrackCommands } from './untrack.commands';

export {
  LinkCommands,
  SilentCommands,
  TrackCommands,
  TrackEditCommands,
  UntrackCommands,
};

export const DeliveryTrackerCommandProviders = [
  TrackCommands,
  TrackEditCommands,
  UntrackCommands,
  LinkCommands,
  SilentCommands,
];

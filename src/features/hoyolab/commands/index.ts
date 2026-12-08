import { HoyolabAccountCommands } from './hoyolab-account.commands';
import { HoyolabRedeemCommands } from './hoyolab-redeem.commands';
import { HoyolabAdminCommands } from './hoyolab-admin.commands';
import { HoyolabLoginCommands } from './hoyolab-login.commands';

export { HoyolabAccountCommands, HoyolabRedeemCommands };

export const HoyolabCommandProviders = [
  HoyolabAccountCommands,
  HoyolabRedeemCommands,
  HoyolabAdminCommands,
  HoyolabLoginCommands,
];

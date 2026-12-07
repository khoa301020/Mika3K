import { HoyolabAccountCommands } from './hoyolab-account.commands';
import { HoyolabRedeemCommands } from './hoyolab-redeem.commands';
import { HoyolabAdminCommands } from './hoyolab-admin.commands';

export { HoyolabAccountCommands, HoyolabRedeemCommands };

export const HoyolabCommandProviders = [
  HoyolabAccountCommands,
  HoyolabRedeemCommands,
  HoyolabAdminCommands,
];

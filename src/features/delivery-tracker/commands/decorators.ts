import { createCommandGroupDecorator } from 'necord';
import { GUILD_AND_DM } from '../../../shared/utils';
export const DeliveryCommandDecorator = createCommandGroupDecorator({
  name: 'delivery',
  contexts: GUILD_AND_DM,
  description: 'Delivery tracker commands',
});

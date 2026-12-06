import { createCommandGroupDecorator } from 'necord';
import { GUILD_ONLY } from '../../../shared/utils';

export const QuoteCommandDecorator = createCommandGroupDecorator({
  name: 'quote',
  contexts: GUILD_ONLY,
  description: 'Quote commands',
});

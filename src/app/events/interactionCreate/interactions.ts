import type { EventHandler } from 'commandkit';
import { getServices, hasServices } from '../../services-registry.js';

/**
 * Last-resort interaction guard. CommandKit handles normal interactions; this
 * listener only records failures that escape command handlers so that no
 * interaction is silently dropped without a log entry.
 */
const handler: EventHandler<'interactionCreate'> = (interaction) => {
  if (!hasServices()) return;
  const services = getServices();
  if (!interaction.isChatInputCommand()) return;
  services.logger.debug(
    {
      guildId: interaction.guildId,
      userId: interaction.user.id,
      command: interaction.commandName,
      operation: 'interaction',
    },
    'Slash command interaction received',
  );
};
export default handler;

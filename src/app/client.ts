import { Client, GatewayIntentBits, Partials } from 'discord.js';
import { getServices, hasServices } from './services-registry.js';

/**
 * Discord client.
 *
 * Privileged intents intentionally not requested:
 *  - MessageContent (no message commands)
 *  - GuildMembers (voice-state payloads already contain the member)
 *  - GuildPresences
 *
 * Partials for GuildMember are required because voice-state updates can
 * reference members that are not cached yet.
 */
const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
  partials: [Partials.GuildMember],
});

/** Send uncaught gateway problems to the structured logger instead of stderr. */
client.on('error', (error) => {
  if (hasServices()) {
    getServices().logger.error(
      { operation: 'discord-client', errorCategory: 'gateway' },
      'Client error',
      error,
    );
  } else {
    // Last-resort diagnostic before services exist; the logger is unavailable.
    process.stderr.write(`[client-error] ${String(error)}\n`);
  }
});

client.on('warn', (message) => {
  if (hasServices()) {
    getServices().logger.warn({ operation: 'discord-client' }, `Client warning: ${message}`);
  }
});

export default client;

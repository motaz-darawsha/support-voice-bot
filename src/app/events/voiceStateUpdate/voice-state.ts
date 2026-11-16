import type { EventHandler } from 'commandkit';
import { getServices, hasServices } from '../../services-registry.js';
import { handleVoiceStateUpdate, type VoiceStateLike } from '../../voice-state-router.js';

/**
 * VOICE_STATE_UPDATE entry point. Never throws: all errors are logged with
 * guild context and contained here so one guild cannot break the gateway
 * event pipeline for others.
 */
const handler: EventHandler<'voiceStateUpdate'> = async (oldState, newState) => {
  if (!hasServices()) return;
  const services = getServices();
  if (services.shuttingDown) return;

  await handleVoiceStateUpdate(
    {
      client: services.client,
      logger: services.logger,
      getManager: (guildId) => services.guilds.get(guildId),
      ensureManager: async (guildId: string) => {
        const stored = services.repository.get(guildId);
        if (!stored?.voiceChannelId) return null;
        try {
          return await services.guilds.ensure(guildId);
        } catch {
          return null;
        }
      },
    },
    // CommandKit's `EventHandler` signature is built from the CommonJS copy of
    // the discord.js declarations, so `oldState`/`newState` carry the CJS
    // `GuildMember`, while `VoiceStateLike` (this project is ESM) resolves to the
    // ESM `GuildMember`. The two are distinct nominal types over the same runtime
    // object (`GuildMember` has a private `_roles`), so the values cannot be
    // assigned without a bridge. Verified: plain assignment is rejected by tsc.
    oldState as VoiceStateLike,
    newState as VoiceStateLike,
  );
};

export default handler;

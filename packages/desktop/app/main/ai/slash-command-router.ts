export const BUILTIN_SLASH_COMMANDS = ['/help', '/skills', '/compact', '/automations'] as const;

export type BuiltinSlashCommand = (typeof BUILTIN_SLASH_COMMANDS)[number];

export type SlashCommandRoute =
  | { kind: 'builtin'; command: BuiltinSlashCommand }
  | { kind: 'skill'; name: string }
  | { kind: 'text' };

interface SlashCommandCatalog {
  isSkill(name: string): boolean;
}

/**
 * App-level slash commands are an exact allowlist. Anything else that happens
 * to start with "/" is ordinary prompt text, never a command syntax error.
 */
export function routeSlashCommand(prompt: string, catalog: SlashCommandCatalog): SlashCommandRoute {
  const command = prompt.trim().split(/\s+/, 1)[0] ?? '';
  const builtin = BUILTIN_SLASH_COMMANDS.find((item) => item === command);
  if (builtin) return { kind: 'builtin', command: builtin };

  const skillPrefix = '/skill:';
  if (command.startsWith(skillPrefix)) {
    const name = command.slice(skillPrefix.length);
    if (name && catalog.isSkill(name)) return { kind: 'skill', name };
  }

  return { kind: 'text' };
}

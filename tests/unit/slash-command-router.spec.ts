import { describe, expect, it } from 'vitest';
import {
  BUILTIN_SLASH_COMMANDS,
  routeSlashCommand,
} from '../../packages/desktop/app/main/ai/slash-command-router';

const catalog = { isSkill: (name: string) => name === 'release-notes' };

describe('routeSlashCommand', () => {
  it.each(BUILTIN_SLASH_COMMANDS)('routes %s as a builtin command', (command) => {
    expect(routeSlashCommand(command, catalog)).toEqual({
      kind: 'builtin',
      command,
    });
  });

  it('keeps arguments on builtin commands', () => {
    expect(routeSlashCommand('/compact  自定义说明', catalog)).toEqual({
      kind: 'builtin',
      command: '/compact',
    });
  });

  it('routes an installed skill command', () => {
    expect(routeSlashCommand('/skill:release-notes', catalog)).toEqual({
      kind: 'skill',
      name: 'release-notes',
    });
  });

  it.each(['/not-a-real-command', '/skill:missing', '/skill:', 'please use /help here'])(
    'treats unmatched slash input as ordinary text: %s',
    (prompt) => {
      expect(routeSlashCommand(prompt, catalog)).toEqual({ kind: 'text' });
    },
  );
});

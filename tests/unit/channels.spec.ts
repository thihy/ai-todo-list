import { describe, it, expect } from 'vitest';
import { isDeclaredChannel, assertKnownChannel } from '../../packages/desktop/app/shared/channels';

describe('IPC channel registry', () => {
  it('accepts declared channels', () => {
    expect(isDeclaredChannel('todo.list')).toBe(true);
    expect(isDeclaredChannel('todo.create')).toBe(true);
    expect(isDeclaredChannel('ai.ask')).toBe(true);
    expect(isDeclaredChannel('settings.set')).toBe(true);
  });

  it('does not expose removed quick-capture channels', () => {
    expect(isDeclaredChannel('capture.submit')).toBe(false);
    expect(isDeclaredChannel('ai.parseCapturePreview')).toBe(false);
  });

  it('accepts the full ai.conversation.* set (L4 regression guard)', () => {
    // channels.ts and ipc-schema.ts must agree on every conversation
    // channel — if DECLARED_CHANNELS forgets one, the renderer's
    // window.todoList.conversation.* calls fail with unknown_channel.
    const set = [
      'ai.conversation.list',
      'ai.conversation.create',
      'ai.conversation.rename',
      'ai.conversation.archive',
      'ai.conversation.unarchive',
      'ai.conversation.delete',
      'ai.conversation.confirmDelete',
      'ai.conversation.history',
    ];
    for (const c of set) {
      expect(isDeclaredChannel(c)).toBe(true);
    }
  });

  it('accepts the app focus + openTaskDir set (#174b regression guard)', () => {
    // DocumentsView's fullscreen button + the open-directory icon both
    // depend on these three being in DECLARED_CHANNELS. If the schema adds
    // a channel but channels.ts misses it, the renderer call fails silently
    // — pin them.
    for (const c of ['app.focus.set', 'app.focus.get', 'app.openTaskDir']) {
      expect(isDeclaredChannel(c)).toBe(true);
    }
  });

  it('rejects unknown channels', () => {
    expect(isDeclaredChannel('todo.explode')).toBe(false);
    expect(isDeclaredChannel('foo.bar')).toBe(false);
    expect(isDeclaredChannel('')).toBe(false);
  });

  it('assertKnownChannel throws on unknown', () => {
    expect(() => assertKnownChannel('nope' as never)).toThrow(/unknown_channel/);
  });

  it('assertKnownChannel returns the channel on hit', () => {
    expect(assertKnownChannel('todo.list')).toBe('todo.list');
  });
});

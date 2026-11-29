// 权限预设 —— 会话级的「用户意图」持久层。
//
// 背景：AI 的会话是首轮才懒创建的。用户在新对话里还没发消息时切预设，
// AI 侧根本没有 session 可以承接。所以选择先落对话的元数据（1.1.0 起住在
// 工作区的 conversation.json 里），等首轮建出 live session 时再 pin 进去。
//
// 本测试锁住三件事：
//   1. 新建对话的 permissionPreset 是 null（= 用户从未显式选择）
//   2. setPermissionPreset 不 bump updatedAt（切预设不是内容变更，
//      不能把会话顶到侧栏顶部）
//   3. 预设值原样 round-trip，包括 null（清除选择）

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConversationStore } from '../../packages/desktop/app/main/files/conversation-store';

describe('权限预设 — 持久层', () => {
  let dir: string;
  let workspace: string;
  let repo: ConversationStore;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'todo-list-preset-'));
    workspace = join(dir, 'ai-workspace');
    repo = new ConversationStore(workspace);
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('新建会话的 permissionPreset 是 null（= 用户从未显式选择）', () => {
    const conv = repo.create({ title: '新对话' });
    expect(conv.permissionPreset).toBeNull();
    expect(repo.get(conv.id)?.permissionPreset).toBeNull();
  });

  it('setPermissionPreset 写入后 get / list 都能读到', () => {
    const conv = repo.create({ title: 'A' });
    expect(repo.setPermissionPreset(conv.id, 'read-only')).toBe(true);
    expect(repo.get(conv.id)?.permissionPreset).toBe('read-only');
    expect(repo.list()[0]?.permissionPreset).toBe('read-only');
    expect(repo.list({ includeArchived: true })[0]?.permissionPreset).toBe('read-only');
  });

  it('四个预设名原样 round-trip', () => {
    const conv = repo.create({ title: 'A' });
    for (const preset of ['read-only', 'workspace-write', 'auto', 'danger-full-access']) {
      repo.setPermissionPreset(conv.id, preset);
      expect(repo.get(conv.id)?.permissionPreset).toBe(preset);
    }
  });

  it('setPermissionPreset(id, null) 清除选择，回到「未选择」', () => {
    const conv = repo.create({ title: 'A' });
    repo.setPermissionPreset(conv.id, 'danger-full-access');
    expect(repo.setPermissionPreset(conv.id, null)).toBe(true);
    expect(repo.get(conv.id)?.permissionPreset).toBeNull();
  });

  it('切预设不 bump updatedAt —— 不能把会话顶到侧栏顶部', () => {
    const a = repo.create({ title: 'A' });
    const b = repo.create({ title: 'B' });
    const beforeA = repo.get(a.id)!.updatedAt;
    const beforeB = repo.get(b.id)!.updatedAt;

    repo.setPermissionPreset(a.id, 'read-only');

    expect(repo.get(a.id)!.updatedAt).toBe(beforeA);
    expect(repo.get(b.id)!.updatedAt).toBe(beforeB);
  });

  it('未知 id 返回 false，不抛', () => {
    expect(repo.setPermissionPreset('no-such-id', 'auto')).toBe(false);
  });

  it('归档对话的预设仍可写（归档 ≠ 冻结配置）', () => {
    const conv = repo.create({ title: 'A' });
    repo.archive(conv.id);
    expect(repo.setPermissionPreset(conv.id, 'workspace-write')).toBe(true);
    expect(repo.get(conv.id)?.permissionPreset).toBe('workspace-write');
  });

  it('delete 后对话没了，预设随之消失', () => {
    const conv = repo.create({ title: 'A' });
    repo.setPermissionPreset(conv.id, 'auto');
    repo.delete(conv.id);
    expect(repo.get(conv.id)).toBeUndefined();
  });
});

describe('权限预设 — 重新打开存储后仍然有效', () => {
  let dir: string;
  let workspace: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'todo-list-preset-reopen-'));
    workspace = join(dir, 'ai-workspace');
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('预设值活过了重新打开', () => {
    const first = new ConversationStore(workspace);
    const conv = first.create({ title: 'A' });
    first.setPermissionPreset(conv.id, 'read-only');

    const second = new ConversationStore(workspace);
    expect(second.get(conv.id)?.permissionPreset).toBe('read-only');
  });
});

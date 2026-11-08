import type Database from 'better-sqlite3';
import { newId } from './schema';
import {
  validateApplication,
  type AppLinkInput,
  type AppLinkSnapshot,
  type LinkAppEntry,
  type LinkApplication,
} from '../../shared/app-links';

interface AppRow {
  id: string;
  config_json: string;
  pinned: number;
  last_used_at: number | null;
}
export class LinkAppRepo {
  constructor(private db: Database.Database) {}
  list(): LinkAppEntry[] {
    return this.db
      .prepare<[], AppRow>('SELECT * FROM link_applications ORDER BY created_at, id')
      .all()
      .map((row) => ({
        ...(JSON.parse(row.config_json) as LinkApplication),
        pinned: Boolean(row.pinned),
        lastUsedAt: row.last_used_at,
      }));
  }
  save(input: unknown): LinkAppEntry {
    const app = validateApplication(input);
    const old = this.list().find((item) => item.id === app.id);
    // Version changes are determined by the persisted definition, never by the renderer.
    for (const template of app.templates) {
      const previous = old?.templates.find((item) => item.id === template.id);
      template.version = previous
        ? previous.version +
          (JSON.stringify({ ...previous, version: 0 }) ===
          JSON.stringify({ ...template, version: 0 })
            ? 0
            : 1)
        : 1;
    }
    this.db
      .prepare(
        `INSERT INTO link_applications(id, config_json, created_at) VALUES (?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET config_json = excluded.config_json`,
      )
      .run(app.id, JSON.stringify(app), Date.now());
    return this.list().find((item) => item.id === app.id)!;
  }
  import(applications: LinkApplication[]): LinkAppEntry[] {
    return this.db.transaction(() =>
      applications.map((input) =>
        this.save({
          ...input,
          id: newId(),
          templates: input.templates.map((template) => ({ ...template, id: newId(), version: 1 })),
        }),
      ),
    )();
  }
  remove(id: string): void {
    this.db.prepare('DELETE FROM link_applications WHERE id = ?').run(id);
  }
  pin(id: string, pinned: boolean): void {
    this.db.prepare('UPDATE link_applications SET pinned = ? WHERE id = ?').run(pinned ? 1 : 0, id);
  }
  used(id: string): void {
    this.db
      .prepare('UPDATE link_applications SET last_used_at = ? WHERE id = ?')
      .run(Date.now(), id);
  }
  snapshot(input: AppLinkInput): AppLinkSnapshot {
    const app = this.list().find((item) => item.id === input.appId && item.enabled);
    const template = app?.templates.find((item) => item.id === input.templateId && item.enabled);
    if (!app || !template) throw Error('应用或模板已停用或删除，请重新选择');
    if (
      !input.parameters ||
      typeof input.parameters !== 'object' ||
      Object.values(input.parameters).some((value) => typeof value !== 'string')
    )
      throw Error('参数格式不正确');
    return {
      app: { id: app.id, name: app.name, icon: app.icon, scheme: app.scheme },
      template,
      parameters: { ...input.parameters },
    };
  }
}

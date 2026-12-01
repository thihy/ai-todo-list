import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import JSZip from 'jszip';
import type { DocumentFileType, RendererDocumentPluginMetadata } from '@ai-todo/contracts';

export type DocumentPluginId = string;

interface Payload {
  version: string;
  entry: string;
  files: string[];
  sha256: Record<string, string>;
  capabilities?: Readonly<Record<string, unknown>> | null;
  packageResources?: string[];
  metadataSha256?: string;
}

function fingerprint(payload: Payload): string {
  return createHash('sha256').update(JSON.stringify(payload.sha256)).digest('hex');
}

function validRelativePath(file: string): boolean {
  return /^[\w./-]+$/.test(file)
    && file.split('/').every(part => part !== '' && part !== '.' && part !== '..');
}

/** The release inventory verifies assets and metadata read from plugin packages. */
export class DocumentPluginStore {
  private readonly owners = new Map<string, DocumentPluginId[]>();
  private readonly installed = new Set<DocumentPluginId>();
  private readonly discoveredMetadata = new Map<string, RendererDocumentPluginMetadata>();
  private readonly installedMetadata = new Map<string, RendererDocumentPluginMetadata>();
  private readonly listeners = new Set<() => void>();
  private mutation: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly root: string,
    private readonly inventory: Record<DocumentPluginId, Payload>,
  ) {
    for (const [id, payload] of Object.entries(inventory)) {
      if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(id)) {
        throw new Error('Invalid document plugin id: ' + id);
      }
      if (!payload.version || !payload.entry || !payload.files.length) {
        throw new Error('Incomplete document plugin payload: ' + id);
      }
      if (new Set(payload.files).size !== payload.files.length) {
        throw new Error('Document plugin payload contains duplicate files: ' + id);
      }
      if (!payload.files.includes(payload.entry)) {
        throw new Error('Document plugin entry is missing from its payload: ' + id);
      }
      for (const resource of payload.packageResources ?? []) {
        if (!payload.files.includes(resource)) {
          throw new Error(
            `Document plugin resource is missing from its payload: ${resource}`,
          );
        }
      }
      for (const file of inventory[id].files) {
        if (!validRelativePath(file)) {
          throw new Error('Invalid plugin asset path: ' + file);
        }
        if (!/^[a-f0-9]{64}$/.test(payload.sha256[file] ?? '')) {
          throw new Error('Missing plugin asset digest: ' + file);
        }
        this.owners.set(file, [...(this.owners.get(file) ?? []), id]);
      }
    }
  }

  async initialize(defaultSource?: string, discoverySource = defaultSource): Promise<void> {
    if (discoverySource) {
      for (const id of Object.keys(this.inventory)) {
        const raw = await readFile(join(discoverySource, id, 'manifest.json'), 'utf8').catch(() => null);
        const metadata = this.parseMetadata(id, raw, true);
        if (metadata) this.discoveredMetadata.set(id, metadata);
      }
    }
    let changed = false;
    for (const id of Object.keys(this.inventory)) {
      const manifest = this.inventory[id];
      const installedPath = join(this.root, id);
      const ready = await readFile(join(installedPath, '.ready'), 'utf8').catch(() => null);
      if (ready === null) continue;
      if (ready !== fingerprint(manifest)) {
        await rm(installedPath, { recursive: true, force: true });
        continue;
      }
      let valid = true;
      for (const file of manifest.files) {
        const body = await readFile(join(installedPath, file)).catch(() => null);
        if (!body || createHash('sha256').update(body).digest('hex') !== manifest.sha256[file]) {
          valid = false;
          break;
        }
      }
      if (valid) {
        const stored = await readFile(join(installedPath, 'manifest.json'), 'utf8').catch(() => null);
        const metadata = this.parseMetadata(id, stored) ?? this.discoveredMetadata.get(id);
        if (metadata) {
          const expected = JSON.stringify(metadata);
          if (stored !== expected) await writeFile(join(installedPath, 'manifest.json'), expected);
          this.installedMetadata.set(id, metadata);
          this.discoveredMetadata.set(id, metadata);
        }
        this.installed.add(id);
        changed = true;
      } else {
        await rm(installedPath, { recursive: true, force: true });
      }
    }
    if (changed) this.emitChange();
    if (defaultSource) {
      for (const id of Object.keys(this.inventory)) {
        const disabled = await stat(join(this.root, `${id}.removed`)).catch(() => null);
        if (!disabled) await this.install(id, join(defaultSource, id));
      }
    }
  }

  available(id: DocumentPluginId): boolean {
    return Object.hasOwn(this.inventory, id) && this.installed.has(id);
  }

  capabilities(id: DocumentPluginId): Readonly<Record<string, unknown>> | null {
    return this.inventory[id]?.capabilities ?? null;
  }

  has(id: DocumentPluginId): boolean {
    return Object.hasOwn(this.inventory, id);
  }

  snapshot(): Readonly<Record<string, boolean>> {
    return Object.fromEntries(
      Object.keys(this.inventory).map(id => [id, this.installed.has(id)]),
    );
  }

  catalog(): Readonly<Record<string, RendererDocumentPluginMetadata>> {
    const entries: Record<string, RendererDocumentPluginMetadata> = {};
    for (const id of Object.keys(this.inventory)) {
      const metadata = this.installedMetadata.get(id) ?? this.discoveredMetadata.get(id);
      if (metadata) entries[id] = metadata;
    }
    return entries;
  }

  private parseMetadata(
    id: string,
    raw: string | null,
    packaged = false,
  ): RendererDocumentPluginMetadata | undefined {
    if (!raw || !this.inventory[id]?.metadataSha256) return undefined;
    try {
      const parsed = JSON.parse(raw);
      const metadata = packaged ? { ...parsed.display, contribution: parsed.contribution } : parsed;
      const digest = createHash('sha256').update(JSON.stringify(metadata)).digest('hex');
      if (digest === this.inventory[id].metadataSha256) return metadata;
    } catch {
      return undefined;
    }
    return undefined;
  }

  entry(id: DocumentPluginId): string | null {
    return this.installed.has(id) ? this.inventory[id]?.entry ?? null : null;
  }

  styles(id: DocumentPluginId): readonly string[] {
    if (!this.installed.has(id)) return [];
    return (this.inventory[id]?.files ?? []).filter(file => file.endsWith('.css'));
  }

  catalogFileTypes(): readonly DocumentFileType[] {
    const fileTypes: DocumentFileType[] = [];
    for (const payload of Object.values(this.inventory)) {
      const candidate = payload.capabilities?.['fileType'];
      if (!candidate || typeof candidate !== 'object') continue;
      const value = candidate as Record<string, unknown>;
      if (
        typeof value.kind !== 'string' ||
        typeof value.label !== 'string' ||
        !Array.isArray(value.fileExtensions) ||
        !value.fileExtensions.every(extension => typeof extension === 'string')
      ) {
        continue;
      }
      fileTypes.push({
        kind: value.kind,
        label: value.label,
        fileExtensions: value.fileExtensions as string[],
        ...(typeof value.order === 'number' ? { order: value.order } : {}),
        ...(typeof value.atomicWrite === 'boolean' ? { atomicWrite: value.atomicWrite } : {}),
        ...(value.referenceKind === 'file' || value.referenceKind === 'drawing'
          ? { referenceKind: value.referenceKind }
          : {}),
        ...(typeof value.supportsVersionDescription === 'boolean'
          ? { supportsVersionDescription: value.supportsVersionDescription }
          : {}),
        ...(typeof value.initialContentTemplate === 'string'
          ? {
              initialContent: (label: string) => (value.initialContentTemplate as string)
                .replaceAll('{{label}}', JSON.stringify(label).slice(1, -1)),
            }
          : {}),
      });
    }
    return fileTypes;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  asset(relativePath: string): string | null | undefined {
    const owners = this.owners.get(relativePath);
    if (!owners) return undefined;
    const id = owners.find(owner => this.installed.has(owner));
    return id ? join(this.root, id, relativePath) : null;
  }

  install(id: DocumentPluginId, source: string): Promise<void> {
    return this.runMutation(async () => {
      if (this.installed.has(id)) return;
      await mkdir(this.root, { recursive: true });
      const temporary = await mkdtemp(join(this.root, '.install-'));
      const payload = this.inventory[id];
      if (!payload) throw new Error('Unknown document plugin: ' + id);
      try {
        const sourceInfo = await stat(source);
        if (sourceInfo.isFile() && sourceInfo.size > 512 * 1024 * 1024) {
          throw new Error('文档插件离线包超过 512 MB 上限。');
        }
        const archive = sourceInfo.isFile()
          ? await JSZip.loadAsync(await readFile(source))
          : null;
        if (!sourceInfo.isDirectory() && !archive) {
          throw new Error('文档插件离线包必须是文件夹或 ZIP。');
        }
        for (const file of payload.files) {
          const body = archive
            ? await archive
              .file(file)
              ?.async('nodebuffer')
              .catch(() => null)
              ?? await archive
                .file(`${id}/${file}`)
                ?.async('nodebuffer')
                .catch(() => null)
            : await readFile(join(source, file)).catch(() => null);
          if (
            !body ||
            body.byteLength > 32 * 1024 * 1024
          ) {
            throw new Error('Invalid plugin asset: ' + file);
          }
          if (createHash('sha256').update(body).digest('hex') !== payload.sha256[file]) {
            throw new Error('插件文件与此版本不匹配：' + file);
          }
          const output = join(temporary, file);
          await mkdir(dirname(output), { recursive: true });
          await writeFile(output, body);
        }
        const rawManifest = archive
          ? await (archive.file('manifest.json') ?? archive.file(id + '/manifest.json'))?.async('string')
          : await readFile(join(source, 'manifest.json'), 'utf8').catch(() => null);
        const metadata = this.parseMetadata(id, rawManifest ?? null, true);
        if (payload.metadataSha256 && !metadata) throw new Error('插件声明与此版本不匹配：' + id);
        if (metadata) await writeFile(join(temporary, 'manifest.json'), JSON.stringify(metadata));
        await writeFile(join(temporary, '.ready'), fingerprint(payload));
        await rm(join(this.root, id), { recursive: true, force: true });
        await rename(temporary, join(this.root, id));
        await rm(join(this.root, `${id}.removed`), { force: true });
        if (metadata) {
          this.installedMetadata.set(id, metadata);
          this.discoveredMetadata.set(id, metadata);
        }
        this.installed.add(id);
        this.emitChange();
      } finally {
        await rm(temporary, { recursive: true, force: true });
      }
    });
  }

  remove(id: DocumentPluginId): Promise<void> {
    return this.runMutation(async () => {
      if (!this.installed.has(id)) return;
      const path = join(this.root, id);
      const removed = await mkdtemp(join(this.root, '.remove-'));
      try {
        await writeFile(join(this.root, `${id}.removed`), '');
        await rename(path, join(removed, id));
        this.installed.delete(id);
        this.installedMetadata.delete(id);
        this.emitChange();
      } finally {
        await rm(removed, { recursive: true, force: true });
      }
    });
  }

  private runMutation(operation: () => Promise<void>): Promise<void> {
    const next = this.mutation.then(operation);
    this.mutation = next.catch(() => undefined);
    return next;
  }

  private emitChange(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // One observer must not prevent the persisted installation state
        // from being committed or other observers from being notified.
      }
    }
  }
}

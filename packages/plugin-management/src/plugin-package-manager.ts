import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import JSZip from 'jszip';
import type {
  PluginPackageId,
  PluginPackageMetadata,
  PluginPackageStatus,
} from '@ai-todo/contracts';

export interface PluginPackagePayload {
  readonly version: string;
  readonly entry: string | null;
  readonly files: readonly string[];
  readonly sha256: Readonly<Record<string, string>>;
  readonly capabilities?: Readonly<Record<string, unknown>> | null;
  readonly packageResources?: readonly string[];
  readonly metadataSha256?: string;
}

export type PluginPackageInventory = Readonly<Record<PluginPackageId, PluginPackagePayload>>;

function fingerprint(payload: PluginPackagePayload): string {
  return createHash('sha256').update(JSON.stringify(payload.sha256)).digest('hex');
}

function validRelativePath(file: string): boolean {
  return (
    /^[\w./-]+$/.test(file) &&
    file.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
  );
}

/**
 * Owns installable plugin package state only. Runtime capabilities belong to
 * the Cordis plugin that consumes a package, never to this manager.
 */
export class PluginPackageManager {
  private readonly owners = new Map<string, PluginPackageId[]>();
  private readonly installed = new Set<PluginPackageId>();
  private readonly discoveredMetadata = new Map<string, PluginPackageMetadata>();
  private readonly installedMetadata = new Map<string, PluginPackageMetadata>();
  private readonly listeners = new Set<() => void>();
  private mutation: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly root: string,
    private readonly inventory: PluginPackageInventory,
  ) {
    for (const [id, payload] of Object.entries(inventory)) {
      if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(id)) {
        throw new Error('Invalid plugin package id: ' + id);
      }
      if (!payload.version || (payload.entry !== null && !payload.files.length)) {
        throw new Error('Incomplete plugin package payload: ' + id);
      }
      if (new Set(payload.files).size !== payload.files.length) {
        throw new Error('Plugin package payload contains duplicate files: ' + id);
      }
      if (payload.entry !== null && !payload.files.includes(payload.entry)) {
        throw new Error('Plugin package entry is missing from its payload: ' + id);
      }
      for (const resource of payload.packageResources ?? []) {
        if (!payload.files.includes(resource)) {
          throw new Error(`Plugin resource is missing from its payload: ${resource}`);
        }
      }
      for (const file of payload.files) {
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
        const raw = await readFile(join(discoverySource, id, 'manifest.json'), 'utf8').catch(
          () => null,
        );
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
        const stored = await readFile(join(installedPath, 'manifest.json'), 'utf8').catch(
          () => null,
        );
        const metadata = this.parseMetadata(id, stored) ?? this.discoveredMetadata.get(id);
        if (metadata) {
          const expected = JSON.stringify(metadata);
          if (stored !== expected) {
            await writeFile(join(installedPath, 'manifest.json'), expected);
          }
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

  ids(): readonly PluginPackageId[] {
    return Object.keys(this.inventory);
  }

  available(id: PluginPackageId): boolean {
    return Object.hasOwn(this.inventory, id) && this.installed.has(id);
  }

  has(id: PluginPackageId): boolean {
    return Object.hasOwn(this.inventory, id);
  }

  snapshot(): Readonly<Record<string, boolean>> {
    return Object.fromEntries(
      Object.keys(this.inventory).map((id) => [id, this.installed.has(id)]),
    );
  }

  status(): PluginPackageStatus {
    const packages: Record<
      string,
      {
        installed: boolean;
        entry: string | null;
        styles: readonly string[];
        metadata: PluginPackageMetadata | null;
        capabilities: Readonly<Record<string, unknown>> | null;
      }
    > = {};
    for (const id of Object.keys(this.inventory)) {
      packages[id] = {
        installed: this.installed.has(id),
        entry: this.entry(id),
        styles: this.styles(id),
        metadata: this.installedMetadata.get(id) ?? this.discoveredMetadata.get(id) ?? null,
        capabilities: this.capabilities(id),
      };
    }
    return { managed: true, packages };
  }

  catalog(): Readonly<Record<string, PluginPackageMetadata>> {
    const entries: Record<string, PluginPackageMetadata> = {};
    for (const id of Object.keys(this.inventory)) {
      const metadata = this.installedMetadata.get(id) ?? this.discoveredMetadata.get(id);
      if (metadata) entries[id] = metadata;
    }
    return entries;
  }

  capabilities(id: PluginPackageId): Readonly<Record<string, unknown>> | null {
    return this.inventory[id]?.capabilities ?? null;
  }

  /**
   * Resolve a file from one installed package. This is a storage primitive;
   * capability ownership remains with the corresponding Cordis plugin.
   */
  packageFile(id: PluginPackageId, relativePath: string): string | null | undefined {
    const payload = this.inventory[id];
    if (!payload) return undefined;
    if (!this.installed.has(id) || !payload.files.includes(relativePath)) {
      return null;
    }
    return join(this.root, id, relativePath);
  }

  private parseMetadata(
    id: string,
    raw: string | null,
    packaged = false,
  ): PluginPackageMetadata | undefined {
    if (!raw || !this.inventory[id]?.metadataSha256) return undefined;
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const candidate = packaged
        ? {
            ...(parsed['display'] as Record<string, unknown> | undefined),
            contribution: parsed['contribution'],
          }
        : parsed;
      if (
        typeof candidate['name'] !== 'string' ||
        typeof candidate['description'] !== 'string' ||
        typeof candidate['icon'] !== 'string'
      ) {
        return undefined;
      }
      const metadata = candidate as unknown as PluginPackageMetadata;
      const digest = createHash('sha256').update(JSON.stringify(metadata)).digest('hex');
      if (digest === this.inventory[id].metadataSha256) return metadata;
    } catch {
      return undefined;
    }
    return undefined;
  }

  entry(id: PluginPackageId): string | null {
    return this.installed.has(id) ? (this.inventory[id]?.entry ?? null) : null;
  }

  styles(id: PluginPackageId): readonly string[] {
    if (!this.installed.has(id)) return [];
    return (this.inventory[id]?.files ?? []).filter((file) => file.endsWith('.css'));
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  asset(relativePath: string): string | null | undefined {
    const owners = this.owners.get(relativePath);
    if (!owners) return undefined;
    const id = owners.find((owner) => this.installed.has(owner));
    return id ? join(this.root, id, relativePath) : null;
  }

  install(id: PluginPackageId, source: string): Promise<void> {
    return this.runMutation(async () => {
      if (this.installed.has(id)) return;
      await mkdir(this.root, { recursive: true });
      const temporary = await mkdtemp(join(this.root, '.install-'));
      const payload = this.inventory[id];
      if (!payload) throw new Error('Unknown plugin package: ' + id);
      try {
        const sourceInfo = await stat(source);
        if (sourceInfo.isFile() && sourceInfo.size > 512 * 1024 * 1024) {
          throw new Error('插件离线包超过 512 MB 上限。');
        }
        const archive = sourceInfo.isFile() ? await JSZip.loadAsync(await readFile(source)) : null;
        if (!sourceInfo.isDirectory() && !archive) {
          throw new Error('插件离线包必须是文件夹或 ZIP。');
        }
        for (const file of payload.files) {
          const body = archive
            ? ((await archive
                .file(file)
                ?.async('nodebuffer')
                .catch(() => null)) ??
              (await archive
                .file(`${id}/${file}`)
                ?.async('nodebuffer')
                .catch(() => null)))
            : await readFile(join(source, file)).catch(() => null);
          if (!body || body.byteLength > 32 * 1024 * 1024) {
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
          ? await (archive.file('manifest.json') ?? archive.file(id + '/manifest.json'))?.async(
              'string',
            )
          : await readFile(join(source, 'manifest.json'), 'utf8').catch(() => null);
        const metadata = this.parseMetadata(id, rawManifest ?? null, true);
        if (payload.metadataSha256 && !metadata) {
          throw new Error('插件声明与此版本不匹配：' + id);
        }
        if (metadata) {
          await writeFile(join(temporary, 'manifest.json'), JSON.stringify(metadata));
        }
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

  remove(id: PluginPackageId): Promise<void> {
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
        // One observer must not block persisted state or other observers.
      }
    }
  }
}

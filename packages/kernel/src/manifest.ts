import { Inject, type Plugin } from '@deepseek-ai/cordis';

export type PluginTier = 'core' | 'optional';
export type PluginShutdownPolicy = 'drain' | 'cancel';

export interface PluginManifestEntry {
  readonly id: string;
  readonly plugin: Plugin<unknown>;
  readonly tier?: PluginTier;
  readonly requiredServices?: readonly string[];
  readonly optionalServices?: readonly string[];
  readonly provides?: readonly string[];
  readonly shutdown?: PluginShutdownPolicy;
  readonly config?: unknown;
}

export interface PluginManifest {
  readonly plugins: readonly PluginManifestEntry[];
}

export interface NormalizedPluginManifestEntry {
  readonly id: string;
  readonly plugin: Plugin<unknown>;
  readonly tier: PluginTier;
  readonly requiredServices: readonly string[];
  readonly optionalServices: readonly string[];
  readonly provides: readonly string[];
  readonly shutdown: PluginShutdownPolicy;
  readonly config: unknown;
}

export interface PluginManifestIssue {
  readonly path: string;
  readonly message: string;
}

export class PluginManifestValidationError extends Error {
  readonly code = 'INVALID_PLUGIN_MANIFEST';

  constructor(readonly issues: readonly PluginManifestIssue[]) {
    super([
      'Invalid plugin manifest:',
      ...issues.map(issue => `- ${issue.path}: ${issue.message}`),
    ].join('\n'));
    this.name = 'PluginManifestValidationError';
  }
}

const PLUGIN_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const SERVICE_NAME = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/;

function isPlugin(value: unknown): value is Plugin<unknown> {
  if (typeof value === 'function') return true;
  return typeof value === 'object' &&
    value !== null &&
    typeof (value as { apply?: unknown }).apply === 'function';
}

function declaredInjections(plugin: Plugin<unknown>): string[] {
  const inject = (plugin as { inject?: Inject }).inject;
  return Object.keys(Inject.resolve(inject));
}

function duplicateValues(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) duplicates.add(value);
    seen.add(value);
  }
  return [...duplicates];
}

function validateServiceList(
  issues: PluginManifestIssue[],
  path: string,
  services: readonly string[],
): void {
  for (const [index, service] of services.entries()) {
    if (!SERVICE_NAME.test(service)) {
      issues.push({
        path: `${path}[${index}]`,
        message: `"${service}" is not a stable service name`,
      });
    }
  }
  for (const duplicate of duplicateValues(services)) {
    issues.push({ path, message: `duplicate service "${duplicate}"` });
  }
}

function dependencyMap(entries: readonly NormalizedPluginManifestEntry[]): {
  providers: Map<string, string>;
  dependencies: Map<string, Set<string>>;
} {
  const providers = new Map<string, string>();
  const dependencies = new Map<string, Set<string>>();
  for (const entry of entries) {
    dependencies.set(entry.id, new Set());
    for (const service of entry.provides) {
      if (!providers.has(service)) providers.set(service, entry.id);
    }
  }

  for (const entry of entries) {
    for (const service of entry.requiredServices) {
      const provider = providers.get(service);
      if (provider && provider !== entry.id) {
        dependencies.get(entry.id)?.add(provider);
      }
    }
  }
  return { providers, dependencies };
}

function findCycle(
  entries: readonly NormalizedPluginManifestEntry[],
  dependencies: Map<string, Set<string>>,
): string[] {
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const stack: string[] = [];

  const visit = (id: string): string[] | null => {
    if (visiting.has(id)) {
      return [...stack.slice(stack.indexOf(id)), id];
    }
    if (visited.has(id)) return null;
    visiting.add(id);
    stack.push(id);
    for (const dependency of dependencies.get(id) ?? []) {
      const cycle = visit(dependency);
      if (cycle) return cycle;
    }
    stack.pop();
    visiting.delete(id);
    visited.add(id);
    return null;
  };

  for (const entry of entries) {
    const cycle = visit(entry.id);
    if (cycle) return cycle;
  }
  return [];
}

function sortEntries(
  entries: readonly NormalizedPluginManifestEntry[],
  dependencies: Map<string, Set<string>>,
): NormalizedPluginManifestEntry[] {
  const byId = new Map(entries.map(entry => [entry.id, entry]));
  const dependents = new Map<string, Set<string>>();
  const remaining = new Map<string, number>();

  for (const entry of entries) {
    remaining.set(entry.id, dependencies.get(entry.id)?.size ?? 0);
    for (const dependency of dependencies.get(entry.id) ?? []) {
      const list = dependents.get(dependency) ?? new Set<string>();
      list.add(entry.id);
      dependents.set(dependency, list);
    }
  }

  const ordered: NormalizedPluginManifestEntry[] = [];
  const ready = entries.filter(entry => remaining.get(entry.id) === 0);
  while (ready.length) {
    const entry = ready.shift()!;
    ordered.push(entry);
    for (const dependent of dependents.get(entry.id) ?? []) {
      const next = (remaining.get(dependent) ?? 0) - 1;
      remaining.set(dependent, next);
      if (next === 0) {
        const target = byId.get(dependent);
        if (target) ready.push(target);
      }
    }
    ready.sort((left, right) => (
      entries.findIndex(entry => entry.id === left.id) -
      entries.findIndex(entry => entry.id === right.id)
    ));
  }
  return ordered;
}

export function normalizePluginManifest(
  manifest: PluginManifest,
): NormalizedPluginManifestEntry[] {
  return manifest.plugins.map(entry => ({
    id: entry.id,
    plugin: entry.plugin,
    tier: entry.tier ?? 'core',
    requiredServices: [...(entry.requiredServices ?? [])],
    optionalServices: [...(entry.optionalServices ?? [])],
    provides: [...(entry.provides ?? [])],
    shutdown: entry.shutdown ?? 'drain',
    config: entry.config,
  }));
}

export function validatePluginManifest(manifest: PluginManifest): PluginManifestIssue[] {
  const issues: PluginManifestIssue[] = [];
  if (!manifest || !Array.isArray(manifest.plugins)) {
    return [{ path: 'plugins', message: 'must be an array' }];
  }

  const entries = normalizePluginManifest(manifest);
  const ids = new Set<string>();
  const providers = new Map<string, string>();

  for (const [index, entry] of entries.entries()) {
    const path = `plugins[${index}]`;
    if (!PLUGIN_ID.test(entry.id)) {
      issues.push({ path: `${path}.id`, message: `"${entry.id}" is not a stable plugin id` });
    }
    if (ids.has(entry.id)) {
      issues.push({ path: `${path}.id`, message: `duplicate plugin id "${entry.id}"` });
    }
    ids.add(entry.id);

    if (entry.tier !== 'core' && entry.tier !== 'optional') {
      issues.push({ path: `${path}.tier`, message: 'must be "core" or "optional"' });
    }
    if (entry.shutdown !== 'drain' && entry.shutdown !== 'cancel') {
      issues.push({ path: `${path}.shutdown`, message: 'must be "drain" or "cancel"' });
    }
    if (!isPlugin(entry.plugin)) {
      issues.push({ path: `${path}.plugin`, message: 'is not a Cordis plugin entrypoint' });
      continue;
    }

    validateServiceList(issues, `${path}.requiredServices`, entry.requiredServices);
    validateServiceList(issues, `${path}.optionalServices`, entry.optionalServices);
    validateServiceList(issues, `${path}.provides`, entry.provides);

    const required = new Set(entry.requiredServices);
    for (const service of entry.optionalServices) {
      if (required.has(service)) {
        issues.push({
          path,
          message: `service "${service}" cannot be both required and optional`,
        });
      }
    }

    for (const injected of declaredInjections(entry.plugin)) {
      if (!required.has(injected)) {
        issues.push({
          path: `${path}.requiredServices`,
          message: `plugin injects "${injected}" but the manifest does not declare it`,
        });
      }
    }

    for (const service of entry.provides) {
      const current = providers.get(service);
      if (current) {
        issues.push({
          path: `${path}.provides`,
          message: `service "${service}" is already provided by "${current}"`,
        });
      } else {
        providers.set(service, entry.id);
      }
    }
  }

  for (const entry of entries) {
    for (const service of entry.requiredServices) {
      const provider = providers.get(service);
      if (provider && provider === entry.id) {
        issues.push({
          path: `plugins.${entry.id}`,
          message: `cannot depend on its own provided service "${service}"`,
        });
      }
      if (provider) {
        const providerEntry = entries.find(candidate => candidate.id === provider);
        if (entry.tier === 'core' && providerEntry?.tier === 'optional') {
          issues.push({
            path: `plugins.${entry.id}`,
            message: `core plugin cannot depend on optional provider "${provider}"`,
          });
        }
      }
    }
  }

  const { dependencies } = dependencyMap(entries);
  const cycle = findCycle(entries, dependencies);
  if (cycle.length) {
    issues.push({
      path: 'plugins',
      message: `required-service dependency cycle: ${cycle.join(' -> ')}`,
    });
  }
  return issues;
}

export function preparePluginManifest(
  manifest: PluginManifest,
): NormalizedPluginManifestEntry[] {
  const issues = validatePluginManifest(manifest);
  if (issues.length) throw new PluginManifestValidationError(issues);

  const entries = normalizePluginManifest(manifest);
  const { dependencies } = dependencyMap(entries);
  const ordered = sortEntries(entries, dependencies);
  return [
    ...ordered.filter(entry => entry.tier === 'core'),
    ...ordered.filter(entry => entry.tier === 'optional'),
  ];
}

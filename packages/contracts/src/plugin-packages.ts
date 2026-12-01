import type { RendererContributionManifest } from './renderer-contributions.js';

export type PluginPackageId = string;

/** Installable package metadata shared by every plugin capability. */
export interface PluginPackageMetadata {
  readonly name: string;
  readonly description: string;
  readonly icon: string;
  readonly contribution?: RendererContributionManifest;
}

export interface PluginPackageState {
  readonly installed: boolean;
  readonly entry: string | null;
  readonly styles: readonly string[];
  readonly metadata: PluginPackageMetadata | null;
  readonly capabilities: Readonly<Record<string, unknown>> | null;
}

export interface PluginPackageStatus {
  readonly managed: boolean;
  readonly packages: Readonly<Record<string, PluginPackageState>>;
}

export interface PluginPackageRequest {
  readonly action: 'status' | 'install' | 'remove';
  readonly id?: PluginPackageId;
}

/**
 * Narrow Cordis-facing view over installable plugin packages. Runtime plugins
 * use this to locate package-owned resources without binding to the package
 * manager implementation.
 */
export interface PluginPackageResourceService {
  available(id: PluginPackageId): boolean;
  subscribe(listener: () => void): () => void;
  packageFile(id: PluginPackageId, relativePath: string): string | null | undefined;
}

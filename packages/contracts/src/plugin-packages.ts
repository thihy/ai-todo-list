import type { RendererContributionManifest } from './renderer-contributions.js';

export type PluginPackageId = string;

export type PluginCapabilityPermissionTier = 'auto' | 'notify-undo' | 'block';

export interface PluginOAuth2Capability {
  readonly authorizationUrl: string;
  readonly tokenUrl: string;
  readonly clientId: string;
  readonly scopes: readonly string[];
  readonly clientSecret?: string;
}

/** Persisted user credential, never shipped in a plugin manifest. */
export interface PluginOAuth2TokenRecord {
  readonly accessToken: string;
  readonly refreshToken?: string;
  readonly scope?: string;
  /** Epoch milliseconds; null/undefined means the provider gave no expiry. */
  readonly expiresAt?: number | null;
}

export interface PluginMcpCapability {
  readonly kind: 'mcp';
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly url: string;
  readonly toolPrefix?: string;
  readonly timeoutMs?: number;
  readonly permissionTier?: PluginCapabilityPermissionTier;
  readonly oauth2?: PluginOAuth2Capability;
}

export interface PluginCliToolCapability {
  readonly name: string;
  readonly description: string;
  /** Defaults to the owning CLI capability's command. */
  readonly command?: readonly string[];
  readonly permissionTier?: PluginCapabilityPermissionTier;
  readonly timeoutMs?: number;
  readonly stdin?: boolean;
}

export interface PluginCliCapability {
  readonly kind: 'cli';
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly command: readonly string[];
  readonly tools: readonly PluginCliToolCapability[];
}

export type PluginCapability = PluginMcpCapability | PluginCliCapability;

export interface PluginCapabilityStatus {
  readonly pluginId: string;
  readonly capabilityId: string;
  readonly kind: 'mcp' | 'cli';
  readonly name: string;
  readonly installed: boolean;
  readonly authorized: boolean;
  readonly message?: string;
  readonly expiresAt?: number | null;
}

export interface PluginCapabilityRuntimeService {
  statuses(pluginId?: string): readonly PluginCapabilityStatus[];
  authorize(pluginId: string, capabilityId: string): Promise<PluginCapabilityStatus>;
  logout(pluginId: string, capabilityId: string): PluginCapabilityStatus;
}

export type PluginCapabilityAction = 'status' | 'authorize' | 'logout';

export interface PluginCapabilityRequest {
  readonly action: PluginCapabilityAction;
  readonly pluginId?: string;
  readonly capabilityId?: string;
}

export interface PluginCapabilityResponse {
  readonly statuses: readonly PluginCapabilityStatus[];
}

export interface PluginCapabilityManifest {
  readonly mcpServers?: readonly PluginMcpCapability[];
  readonly cli?: readonly PluginCliCapability[];
}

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

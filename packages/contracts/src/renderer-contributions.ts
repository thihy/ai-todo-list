import type { RendererAppEvent } from './renderer-api.js';
import type {
  DocumentImportFormat,
  DocumentImportOption,
} from './document-import.js';

export type RendererContributionKind =
  | 'navigation'
  | 'pane'
  | 'settings'
  | 'editor'
  | 'assistant-capability'
  | 'tool-presentation'
  | 'manifest';

export interface RendererNavigationContribution {
  readonly id: string;
  readonly label: string;
  readonly route: string;
  readonly order: number;
  readonly icon?: string;
}

export interface RendererPaneContribution {
  readonly id: string;
  readonly route: string;
  readonly title: string;
  readonly slot: 'primary' | 'detail' | 'auxiliary';
  readonly order: number;
  readonly lazyLoadKey: string;
}

export interface RendererSettingsSectionContribution {
  readonly id: string;
  readonly title: string;
  readonly group: string;
  readonly order: number;
  readonly lazyLoadKey: string;
}

export interface RendererEditorEntryContribution {
  readonly pluginLabel?: string;
  readonly id: string;
  readonly label: string;
  readonly documentKinds: readonly string[];
  readonly fileExtensions: readonly string[];
  readonly defaultTitle: string;
  /** Whether the entry can create a new document before its payload loads. */
  readonly createsDocuments?: boolean;
  readonly icon?: string;
  readonly referenceKind?: 'file' | 'drawing';
  readonly payloadId?: string;
  /** Assigned by the host composer from the owning manifest. */
  readonly pluginId?: string;
  readonly order: number;
  readonly editorLazyLoadKey: string;
  readonly previewLazyLoadKey?: string;
  readonly createLazyLoadKey?: string;
  readonly importFormats?: readonly DocumentImportFormat[];
  readonly importOptions?: readonly DocumentImportOption[];
}

export interface RendererToolPresentationContribution {
  readonly id: string;
  readonly toolNames: readonly string[];
  readonly order: number;
  readonly lazyLoadKey: string;
  readonly payloadId?: string;
  /** Assigned by the host composer from the owning manifest. */
  readonly pluginId?: string;
}

export interface RendererAssistantCapabilityContribution {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly icon?: string;
  readonly order: number;
  readonly lazyLoadKey: string;
  readonly placement?: 'toolbar' | 'composer' | 'both';
  readonly presentation?: 'popover' | 'dialog';
  readonly command?: string;
  /** Assigned by the host composer from the owning manifest. */
  readonly pluginId?: string;
}

export interface RendererPushEventContribution {
  readonly name: RendererAppEvent;
}

export interface RendererContributionManifest {
  readonly pluginId: string;
  readonly enabled?: boolean;
  readonly pushEvents?: readonly RendererPushEventContribution[];
  readonly navigation?: readonly RendererNavigationContribution[];
  readonly panes?: readonly RendererPaneContribution[];
  readonly settingsSections?: readonly RendererSettingsSectionContribution[];
  readonly editorEntries?: readonly RendererEditorEntryContribution[];
  readonly assistantCapabilities?: readonly RendererAssistantCapabilityContribution[];
  readonly toolPresentations?: readonly RendererToolPresentationContribution[];
}

export interface RendererContributionError {
  readonly pluginId: string;
  readonly kind: RendererContributionKind;
  readonly code: 'duplicate_id' | 'invalid_contribution';
  readonly contributionId?: string;
  readonly message: string;
}

export interface ComposedRendererContributions {
  readonly navigation: readonly RendererNavigationContribution[];
  readonly panes: readonly RendererPaneContribution[];
  readonly settingsSections: readonly RendererSettingsSectionContribution[];
  readonly editorEntries: readonly RendererEditorEntryContribution[];
  readonly assistantCapabilities: readonly RendererAssistantCapabilityContribution[];
  readonly toolPresentations: readonly RendererToolPresentationContribution[];
  readonly pushEvents: readonly RendererPushEventContribution[];
  readonly errors: readonly RendererContributionError[];
}

import type { DocumentVersion } from './documents.js';
import type {
  DocumentImportFormat,
  DocumentImportOption,
} from './document-import.js';
import type { DocumentFileType, DocumentKind } from './tasks.js';

export interface DocumentVersionBody {
  readonly body: string;
  readonly versions: readonly DocumentVersion[];
}

/**
 * A document format owns how its version ledger is embedded in the file.
 * The host owns ledger sequencing, Git history, and the version panel.
 */
export interface DocumentVersionCodec {
  readonly id: string;
  split(content: string): DocumentVersionBody;
  join(body: string, versions: readonly DocumentVersion[]): string;
  sameBody?(left: string, right: string): boolean;
}

export interface DocumentVersionDescriptionInput {
  readonly fileName: string;
  readonly base: string | null;
  readonly current: string;
  readonly firstVersion: boolean;
}

/**
 * Format-neutral input for the AI layer. Optional editors own any
 * format-specific normalization and expose only this context through Cordis.
 */
export interface DocumentVersionDescriptionContext
extends DocumentVersionDescriptionInput {
  readonly format: string;
  /**
   * Trusted, editor-owned guidance for describing this document format.
   * The generic AI implementation includes it in the model input.
   */
  readonly instructions?: string;
}

export type DocumentVersionDescriptionAdapter = (
  input: DocumentVersionDescriptionInput,
) => DocumentVersionDescriptionContext;

export interface DocumentEditorBackendContribution {
  readonly id: string;
  readonly kinds: readonly DocumentKind[];
  readonly fileTypes: readonly DocumentFileType[];
  readonly versionCodec: DocumentVersionCodec;
  readonly importFormats?: readonly DocumentImportFormat[];
  readonly importOptions?: readonly DocumentImportOption[];
  readonly versionDescription?: DocumentVersionDescriptionAdapter;
}

/**
 * Host-owned availability registry for optional document editors. File kinds
 * remain recognizable while an editor is absent, but new documents are only
 * created through an active editor capability.
 */
export interface DocumentEditorBackendService {
  /**
   * Seed serializable format metadata before code is activated. This keeps
   * files listable after an unavailable editor and across restarts.
   */
  registerCatalog(fileType: DocumentFileType): () => void;
  register(contribution: DocumentEditorBackendContribution): () => void;
  isAvailable(kind: DocumentKind): boolean;
  activeKinds(): readonly DocumentKind[];
  /** Active types are usable for creation, import, and persistence. */
  activeFileTypes(): readonly DocumentFileType[];
  /**
   * Catalog types remain recognizable after an editor payload is removed so
   * existing files stay visible. Only the file descriptor is retained.
   */
  catalogFileTypes(): readonly DocumentFileType[];
  activeFileExtensions(): readonly string[];
  kindForFileName(fileName: string): DocumentKind | null;
  versionCodecForFileName(fileName: string): DocumentVersionCodec | null;
  importFormats(): readonly DocumentImportFormat[];
  importOptions(): readonly DocumentImportOption[];
  supportsVersionDescription(kind: DocumentKind): boolean;
  versionDescriptionContext(
    kind: DocumentKind,
    input: DocumentVersionDescriptionInput,
  ): DocumentVersionDescriptionContext | null;
}

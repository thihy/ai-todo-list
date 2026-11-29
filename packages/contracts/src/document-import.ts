export interface ImportedDocument {
  readonly fileName: string;
  readonly content: string;
}

export interface DocumentImportFormat {
  readonly id: string;
  readonly label: string;
  readonly extensions: readonly string[];
  readonly icon?: 'document' | 'drawing' | 'mindmap';
  readonly mode?: 'copy' | 'convert';
}

export interface DocumentImportOption {
  readonly id: string;
  readonly label: string;
}

export type DocumentImportOptions = Readonly<Record<string, boolean | undefined>>;

export interface DocumentImportConverter {
  readonly id: string;
  /** Lower-case extensions with a leading dot. */
  readonly extensions: readonly string[];
  /** Optional extra gate for converters that share an extension. */
  matches?(path: string, options: DocumentImportOptions): boolean;
  convert(
    path: string,
    options: DocumentImportOptions,
  ): Promise<readonly ImportedDocument[]>;
}

export interface DocumentImportService {
  register(converter: DocumentImportConverter): () => void;
  extensions(): readonly string[];
  convert(
    path: string,
    options: DocumentImportOptions,
  ): Promise<readonly ImportedDocument[] | null>;
}

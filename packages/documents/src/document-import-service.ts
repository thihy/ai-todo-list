import { extname } from 'node:path';
import {
  APP_SERVICE_KEYS,
  type DocumentImportConverter,
  type DocumentImportOptions,
  type DocumentImportService,
  type ImportedDocument,
} from '@ai-todo/contracts';
import type { Plugin } from '@ai-todo/kernel';

function normalizedExtension(extension: string): string {
  const value = extension.trim().toLowerCase();
  if (!value) throw new Error('Document importer extension cannot be empty.');
  return value.startsWith('.') ? value : `.${value}`;
}

export class DocumentImportRegistry implements DocumentImportService {
  private readonly converters = new Map<string, DocumentImportConverter>();

  register(converter: DocumentImportConverter): () => void {
    if (!/^[a-z][a-z0-9]*(?:[-._][a-z0-9]+)*$/.test(converter.id)) {
      throw new Error(`Invalid document importer id: ${converter.id}`);
    }
    if (this.converters.has(converter.id)) {
      throw new Error(`Document importer already registered: ${converter.id}`);
    }
    const normalized: DocumentImportConverter = {
      ...converter,
      extensions: converter.extensions.map(normalizedExtension),
    };
    this.converters.set(normalized.id, normalized);

    let active = true;
    return () => {
      if (!active) return;
      active = false;
      if (this.converters.get(normalized.id) === normalized) {
        this.converters.delete(normalized.id);
      }
    };
  }

  extensions(): readonly string[] {
    return [...new Set(
      [...this.converters.values()].flatMap(converter => converter.extensions),
    )];
  }

  async convert(
    path: string,
    options: DocumentImportOptions,
  ): Promise<readonly ImportedDocument[] | null> {
    const extension = extname(path).toLowerCase();
    for (const converter of this.converters.values()) {
      if (!converter.extensions.includes(extension)) continue;
      if (converter.matches && !converter.matches(path, options)) continue;
      return converter.convert(path, options);
    }
    return null;
  }
}

export function createDocumentImportServicePlugin(): Plugin<unknown> {
  return {
    name: 'document-import-registry',
    apply(ctx) {
      const service = new DocumentImportRegistry();
      ctx.provide(APP_SERVICE_KEYS.documentImporters, service);
    },
  };
}

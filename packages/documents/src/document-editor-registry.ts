import {
  APP_SERVICE_KEYS,
  type DocumentEditorBackendContribution,
  type DocumentEditorBackendService,
  type DocumentFileType,
  type DocumentImportFormat,
  type DocumentImportOption,
  type DocumentKind,
  type DocumentVersionCodec,
  type DocumentVersionDescriptionContext,
  type DocumentVersionDescriptionInput,
} from '@ai-todo/contracts';
import type { Plugin } from '@ai-todo/kernel';
import { markdownVersionCodec } from './document-versions.js';
import { BUILTIN_DOCUMENT_FILE_TYPES } from './task-files.js';

const CORE_KINDS = new Set<DocumentKind>(['progress', 'note_md']);
const CONTRIBUTION_ID = /^[a-z][a-z0-9]*(?:[-._][a-z0-9]+)*$/;
const FILE_EXTENSION = /^\.[a-z0-9][a-z0-9._-]*$/;

interface RegisteredEditor {
  readonly contribution: DocumentEditorBackendContribution;
  readonly fileTypes: readonly DocumentFileType[];
}

function normalizedFileType(fileType: DocumentFileType): DocumentFileType {
  if (!fileType.kind.trim() || !fileType.label.trim()) {
    throw new Error('Document file types require a stable kind and label');
  }
  const extensions = [...new Set(fileType.fileExtensions.map(extension => {
    const normalized = extension.toLowerCase();
    if (!FILE_EXTENSION.test(normalized)) {
      throw new Error(`Invalid document extension: ${extension}`);
    }
    return normalized;
  }))];
  const exactNames = [...new Set(
    (fileType.exactFileNames ?? []).map(name => name.toLowerCase()),
  )];
  if (!extensions.length && !exactNames.length) {
    throw new Error(`Document kind ${fileType.kind} has no file mapping`);
  }
  return {
    ...fileType,
    fileExtensions: extensions,
    ...(exactNames.length ? { exactFileNames: exactNames } : {}),
  };
}

function catalogFileType(fileType: DocumentFileType): DocumentFileType {
  return {
    kind: fileType.kind,
    label: fileType.label,
    fileExtensions: fileType.fileExtensions,
    ...(fileType.exactFileNames
      ? { exactFileNames: fileType.exactFileNames }
      : {}),
    ...(fileType.order === undefined ? {} : { order: fileType.order }),
    ...(fileType.atomicWrite === undefined
      ? {}
      : { atomicWrite: fileType.atomicWrite }),
    ...(fileType.referenceKind
      ? { referenceKind: fileType.referenceKind }
      : {}),
    ...(fileType.supportsVersionDescription === undefined
      ? {}
      : {
          supportsVersionDescription:
            fileType.supportsVersionDescription,
        }),
    ...(fileType.initialContent
      ? { initialContent: fileType.initialContent }
      : {}),
    ...(fileType.validateContent
      ? { validateContent: fileType.validateContent }
      : {}),
  };
}

function matchesExtension(fileName: string, extension: string): boolean {
  return fileName.toLowerCase().endsWith(extension);
}

export class DocumentEditorBackendRegistry
implements DocumentEditorBackendService {
  private readonly owners = new Map<string, RegisteredEditor>();
  private readonly catalog = new Map<DocumentKind, DocumentFileType>();

  constructor() {
    for (const fileType of BUILTIN_DOCUMENT_FILE_TYPES) {
      this.catalog.set(fileType.kind, normalizedFileType(fileType));
    }
  }

  registerCatalog(fileType: DocumentFileType): () => void {
    const normalized = catalogFileType(normalizedFileType(fileType));
    if (CORE_KINDS.has(normalized.kind)) {
      throw new Error(
        `Document editor cannot replace core kind ${normalized.kind}.`,
      );
    }
    this.assertCatalogOwnership(normalized);
    const previous = this.catalog.get(normalized.kind);
    this.catalog.set(normalized.kind, normalized);
    return () => {
      if (this.catalog.get(normalized.kind) !== normalized) return;
      if (previous) this.catalog.set(normalized.kind, previous);
      else this.catalog.delete(normalized.kind);
    };
  }

  register(contribution: DocumentEditorBackendContribution): () => void {
    if (!CONTRIBUTION_ID.test(contribution.id)) {
      throw new Error(`Invalid document editor id: ${contribution.id}`);
    }
    if (!contribution.kinds.length) {
      throw new Error(`Document editor ${contribution.id} has no kinds.`);
    }
    if (!contribution.versionCodec.id.trim()) {
      throw new Error(
        `Document editor ${contribution.id} has no version codec id.`,
      );
    }
    if (this.owners.has(contribution.id)) {
      throw new Error(
        `Document editor already registered: ${contribution.id}`,
      );
    }

    const fileTypes = contribution.fileTypes.map(normalizedFileType);
    const kindSet = new Set(contribution.kinds);
    if (
      kindSet.size !== contribution.kinds.length ||
      fileTypes.length !== kindSet.size ||
      fileTypes.some(fileType => !kindSet.has(fileType.kind))
    ) {
      throw new Error(
        `Document editor ${contribution.id} kinds must match its file types.`,
      );
    }
    for (const kind of contribution.kinds) {
      if (CORE_KINDS.has(kind)) {
        throw new Error(`Document editor cannot replace core kind ${kind}.`);
      }
      const owner = [...this.owners.values()].find(active =>
        active.contribution.kinds.includes(kind));
      if (owner) {
        throw new Error(
          `Document kind ${kind} is already provided by ${owner.contribution.id}.`,
        );
      }
    }
    for (const candidate of fileTypes) {
      this.assertActiveFileOwnership(contribution.id, candidate);
      this.assertCatalogOwnership(candidate);
    }

    const normalizedContribution: DocumentEditorBackendContribution = {
      ...contribution,
      kinds: [...kindSet],
      fileTypes,
      importFormats: [...(contribution.importFormats ?? [])],
      importOptions: [...(contribution.importOptions ?? [])],
    };
    const registered = {
      contribution: normalizedContribution,
      fileTypes,
    };
    this.owners.set(normalizedContribution.id, registered);
    for (const fileType of fileTypes) {
      this.catalog.set(fileType.kind, catalogFileType(fileType));
    }

    let active = true;
    return () => {
      if (!active) return;
      active = false;
      if (this.owners.get(normalizedContribution.id) === registered) {
        this.owners.delete(normalizedContribution.id);
      }
    };
  }

  isAvailable(kind: DocumentKind): boolean {
    if (CORE_KINDS.has(kind)) return true;
    return [...this.owners.values()].some(owner =>
      owner.contribution.kinds.includes(kind));
  }

  activeKinds(): readonly DocumentKind[] {
    return [...new Set([
      ...CORE_KINDS,
      ...[...this.owners.values()].flatMap(owner =>
        owner.contribution.kinds),
    ])].sort();
  }

  activeFileTypes(): readonly DocumentFileType[] {
    return [
      ...BUILTIN_DOCUMENT_FILE_TYPES,
      ...[...this.owners.values()].flatMap(owner => owner.fileTypes),
    ];
  }

  catalogFileTypes(): readonly DocumentFileType[] {
    return [...this.catalog.values()].sort((left, right) => (
      (left.order ?? 0) - (right.order ?? 0) ||
      left.kind.localeCompare(right.kind)
    ));
  }

  activeFileExtensions(): readonly string[] {
    return [...new Set(
      this.catalogFileTypes()
        .filter(fileType => this.isAvailable(fileType.kind))
        .flatMap(fileType => fileType.fileExtensions),
    )];
  }

  kindForFileName(fileName: string): DocumentKind | null {
    const normalized = fileName.toLowerCase();
    const fileTypes = this.catalogFileTypes();
    for (const fileType of fileTypes) {
      if (fileType.exactFileNames?.includes(normalized)) return fileType.kind;
    }
    for (const fileType of fileTypes) {
      if (fileType.fileExtensions.some(extension =>
        matchesExtension(fileName, extension))) {
        return fileType.kind;
      }
    }
    return null;
  }

  versionCodecForFileName(fileName: string): DocumentVersionCodec | null {
    const kind = this.kindForFileName(fileName);
    if (!kind) return null;
    if (CORE_KINDS.has(kind)) return markdownVersionCodec;
    return [...this.owners.values()].find(owner =>
      owner.contribution.kinds.includes(kind))
      ?.contribution.versionCodec ?? null;
  }

  importFormats(): readonly DocumentImportFormat[] {
    return [...this.owners.values()]
      .flatMap(owner => owner.contribution.importFormats ?? [])
      .sort((left, right) => left.label.localeCompare(right.label));
  }

  importOptions(): readonly DocumentImportOption[] {
    return [...this.owners.values()]
      .flatMap(owner => owner.contribution.importOptions ?? []);
  }

  supportsVersionDescription(kind: DocumentKind): boolean {
    if (CORE_KINDS.has(kind)) return true;
    return [...this.owners.values()].some(owner =>
      owner.contribution.kinds.includes(kind) &&
      owner.contribution.versionDescription !== undefined);
  }

  versionDescriptionContext(
    kind: DocumentKind,
    input: DocumentVersionDescriptionInput,
  ): DocumentVersionDescriptionContext | null {
    if (CORE_KINDS.has(kind)) {
      return { ...input, format: 'Markdown' };
    }
    const owner = [...this.owners.values()].find(contribution =>
      contribution.contribution.kinds.includes(kind));
    return owner?.contribution.versionDescription?.(input) ?? null;
  }

  private assertCatalogOwnership(fileType: DocumentFileType): void {
    for (const current of this.catalog.values()) {
      if (current.kind === fileType.kind) continue;
      const duplicateExtension = current.fileExtensions.find(extension =>
        fileType.fileExtensions.includes(extension));
      if (duplicateExtension) {
        throw new Error(
          `Document extension ${duplicateExtension} is owned by ${current.kind}.`,
        );
      }
      const duplicateName = current.exactFileNames?.find(name =>
        fileType.exactFileNames?.includes(name));
      if (duplicateName) {
        throw new Error(
          `Document filename ${duplicateName} is owned by ${current.kind}.`,
        );
      }
    }
  }

  private assertActiveFileOwnership(
    id: string,
    fileType: DocumentFileType,
  ): void {
    for (const owner of this.owners.values()) {
      if (owner.contribution.id === id) continue;
      for (const current of owner.fileTypes) {
        const duplicateExtension = current.fileExtensions.find(extension =>
          fileType.fileExtensions.includes(extension));
        if (duplicateExtension) {
          throw new Error(
            `Document extension ${duplicateExtension} is owned by ${owner.contribution.id}.`,
          );
        }
        const duplicateName = current.exactFileNames?.find(name =>
          fileType.exactFileNames?.includes(name));
        if (duplicateName) {
          throw new Error(
            `Document filename ${duplicateName} is owned by ${owner.contribution.id}.`,
          );
        }
      }
    }
  }
}

export function createDocumentEditorBackendPlugin(): Plugin<unknown> {
  return {
    name: 'document-editor-availability',
    apply(ctx) {
      ctx.provide(
        APP_SERVICE_KEYS.documentEditors,
        new DocumentEditorBackendRegistry(),
      );
    },
  };
}

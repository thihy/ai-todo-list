import type { DocumentFileType } from '@ai-todo/contracts';

/**
 * Project generic plugin capabilities into the document registry contract.
 * Plugin package management deliberately knows nothing about file formats.
 */
export function documentFileTypesFromCapabilities(
  capabilities: Readonly<Record<string, unknown>> | null | undefined,
): readonly DocumentFileType[] {
  const candidate = capabilities?.['fileType'];
  if (!candidate || typeof candidate !== 'object') return [];
  const value = candidate as Record<string, unknown>;
  if (
    typeof value.kind !== 'string' ||
    typeof value.label !== 'string' ||
    !Array.isArray(value.fileExtensions) ||
    !value.fileExtensions.every((extension) => typeof extension === 'string')
  ) {
    return [];
  }
  return [
    {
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
            initialContent: (label: string) =>
              (value.initialContentTemplate as string).replaceAll(
                '{{label}}',
                JSON.stringify(label).slice(1, -1),
              ),
          }
        : {}),
    },
  ];
}

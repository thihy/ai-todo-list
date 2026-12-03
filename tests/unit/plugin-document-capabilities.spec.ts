import { expect, it } from 'vitest';
import { documentFileTypesFromCapabilities } from '../../packages/documents/src';

it('projects packaged document capabilities without coupling plugin management', () => {
  const fileTypes = documentFileTypesFromCapabilities({
    fileType: {
      kind: 'note_md',
      label: '笔记',
      fileExtensions: ['.md'],
      order: 3,
      atomicWrite: true,
      referenceKind: 'file',
      supportsVersionDescription: true,
      initialContentTemplate: '# {{label}}\n',
    },
  });

  expect(fileTypes).toHaveLength(1);
  expect(fileTypes[0]).toMatchObject({
    kind: 'note_md',
    label: '笔记',
    fileExtensions: ['.md'],
    order: 3,
    atomicWrite: true,
    referenceKind: 'file',
    supportsVersionDescription: true,
  });
  expect(fileTypes[0]?.initialContent?.('架构')).toBe('# 架构\n');
  expect(documentFileTypesFromCapabilities(null)).toEqual([]);
});

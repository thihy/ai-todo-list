import type {
  DocumentVersion,
  DocumentVersionBody,
  DocumentVersionCodec,
} from '@ai-todo/contracts';

function split(content: string): DocumentVersionBody {
  let root: unknown;
  try {
    root = JSON.parse(content);
  } catch {
    return { body: content, versions: [] };
  }
  if (!root || typeof root !== 'object' || Array.isArray(root)) {
    return { body: content, versions: [] };
  }
  const record = root as Record<string, unknown>;
  const raw = Array.isArray(record.versions) ? record.versions : [];
  const versions: DocumentVersion[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    const version = Number(entry.version);
    const createdAt = typeof entry.createdAt === 'string'
      ? Date.parse(entry.createdAt)
      : Number(entry.createdAt);
    if (!Number.isFinite(version) || !Number.isFinite(createdAt)) continue;
    versions.push({
      version,
      createdAt,
      description: typeof entry.description === 'string'
        ? entry.description
        : '',
    });
  }
  delete record.versions;
  return { body: JSON.stringify(root), versions };
}

function join(
  body: string,
  versions: readonly DocumentVersion[],
): string {
  let root: unknown;
  try {
    root = JSON.parse(body);
  } catch {
    return body;
  }
  if (!root || typeof root !== 'object' || Array.isArray(root)) {
    return body;
  }
  const record = root as Record<string, unknown>;
  if (versions.length) {
    record.versions = versions.map(version => ({
      version: version.version,
      createdAt: new Date(version.createdAt).toISOString(),
      description: version.description,
    }));
  } else {
    delete record.versions;
  }
  return JSON.stringify(root);
}

function sameBody(left: string, right: string): boolean {
  try {
    return JSON.stringify(JSON.parse(left)) === JSON.stringify(JSON.parse(right));
  } catch {
    return false;
  }
}

export const mindMapVersionCodec: DocumentVersionCodec = {
  id: 'mindmap-json-version-field',
  split,
  join,
  sameBody,
};

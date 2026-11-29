import type {
  DocumentVersion,
  DocumentVersionBody,
  DocumentVersionCodec,
} from '@ai-todo/contracts';

function split(content: string): DocumentVersionBody {
  let scene: unknown;
  try {
    scene = JSON.parse(content);
  } catch {
    return { body: content, versions: [] };
  }
  if (!scene || typeof scene !== 'object' || Array.isArray(scene)) {
    return { body: content, versions: [] };
  }
  const record = scene as Record<string, unknown>;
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
  return { body: JSON.stringify(scene), versions };
}

function join(
  body: string,
  versions: readonly DocumentVersion[],
): string {
  let scene: unknown;
  try {
    scene = JSON.parse(body);
  } catch {
    return body;
  }
  if (!scene || typeof scene !== 'object' || Array.isArray(scene)) {
    return body;
  }
  const record = scene as Record<string, unknown>;
  if (versions.length) {
    record.versions = versions.map(version => ({
      version: version.version,
      createdAt: new Date(version.createdAt).toISOString(),
      description: version.description,
    }));
  } else {
    delete record.versions;
  }
  return JSON.stringify(scene);
}

function sameBody(left: string, right: string): boolean {
  try {
    return JSON.stringify(JSON.parse(left)) === JSON.stringify(JSON.parse(right));
  } catch {
    return false;
  }
}

export const drawingVersionCodec: DocumentVersionCodec = {
  id: 'excalidraw-json-version-field',
  split,
  join,
  sameBody,
};

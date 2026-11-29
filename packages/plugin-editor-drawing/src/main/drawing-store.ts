// Excalidraw files use opaque references derived from task id + exact filename.
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import {
  assertDrawingScene,
  drawingFileId,
  type DrawingMeta,
  type ULID,
} from '@ai-todo/contracts';
import {
  allocateFileName,
  joinVersions,
  splitVersions,
  type TaskFileIndex,
} from '@ai-todo/documents';
import {
  drawingFileName,
  drawingPreviewName,
} from './document-paths.js';
import { drawingVersionCodec } from './version-codec.js';

export { drawingFileId };

export type DrawingStoreMutation =
  | { readonly type: 'save'; readonly id: ULID }
  | { readonly type: 'delete'; readonly id: ULID }
  | { readonly type: 'rename'; readonly id: ULID }
  | { readonly type: 'thumbnail'; readonly id: ULID }
  | { readonly type: 'render'; readonly id: ULID };

function decodeId(id: string): { todoId: string; fileName: string } {
  const match = /^file:([^:]+):([^:]+)$/.exec(id);
  if (!match) {
    throw new Error(
      'drawing_not_found: 请重新获取 drawing_list 中的文件引用',
    );
  }
  const todoId = decodeURIComponent(match[1]!);
  const fileName = decodeURIComponent(match[2]!);
  if (
    !fileName ||
    basename(fileName) !== fileName ||
    /[/\\:\x00]/.test(fileName) ||
    fileName.startsWith('.')
  ) {
    throw new Error('invalid_drawing_file');
  }
  if (!fileName.toLowerCase().endsWith('.excalidraw')) {
    throw new Error('invalid_drawing_file');
  }
  return { todoId, fileName };
}

const PNG_DATA_URL_PREFIX = 'data:image/png;base64,';

export class DrawingStore {
  private readonly listeners = new Set<
    (mutation: DrawingStoreMutation) => void
  >();

  constructor(
    private readonly resolveTaskDir: (id: ULID) => string,
    private readonly files?: TaskFileIndex,
    private readonly onChange?: () => void,
  ) {}

  subscribe(listener: (mutation: DrawingStoreMutation) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  list(todoId: ULID): DrawingMeta[] {
    const dir = this.resolveTaskDir(todoId);
    if (!existsSync(dir)) return [];
    return readdirSync(dir, { withFileTypes: true })
      .filter(file =>
        file.isFile() &&
        !file.name.startsWith('.') &&
        file.name.toLowerCase().endsWith('.excalidraw')
      )
      .map(file => this.meta(todoId, file.name))
      .sort((left, right) => (
        (left.title ?? '').localeCompare(
          right.title ?? '',
          'zh-Hans-CN',
        )
      ));
  }

  get(id: ULID): DrawingMeta | null {
    const { todoId, fileName } = decodeId(id);
    if (!existsSync(join(this.resolveTaskDir(todoId), fileName))) return null;
    return this.meta(todoId, fileName);
  }

  read(id: ULID): unknown {
    const { todoId, fileName } = decodeId(id);
    const raw = readFileSync(
      join(this.resolveTaskDir(todoId), fileName),
      'utf8',
    );
    return JSON.parse(splitVersions(raw, drawingVersionCodec).body);
  }

  save(
    todoId: ULID,
    scene: unknown,
    id?: ULID,
    title?: string,
  ): DrawingMeta {
    assertDrawingScene(scene);
    const dir = this.resolveTaskDir(todoId);
    mkdirSync(dir, { recursive: true });
    let fileName: string;
    if (id) {
      const reference = decodeId(id);
      if (reference.todoId !== todoId) {
        throw new Error('drawing_task_mismatch');
      }
      if (!this.get(id)) throw new Error('drawing_not_found: ' + id);
      fileName = reference.fileName;
      if (title !== undefined && title !== fileName.slice(0, -11)) {
        fileName = this.renameCore(id, title)!.fileName!;
      }
    } else {
      fileName = allocateFileName(
        dir,
        drawingFileName(title),
        new Set(this.list(todoId).map(file => file.fileName!)),
      );
    }
    const previous = id
      ? splitVersions(
          readFileSync(join(dir, fileName), 'utf8'),
          drawingVersionCodec,
        ).versions
      : [];
    const body = splitVersions(
      JSON.stringify(scene),
      drawingVersionCodec,
    ).body;
    writeFileSync(
      join(dir, fileName),
      joinVersions(body, previous, drawingVersionCodec),
      { encoding: 'utf8', flag: id ? 'w' : 'wx' },
    );
    this.files?.invalidate(dir);
    const meta = this.meta(todoId, fileName);
    this.notify({ type: 'save', id: meta.id });
    return meta;
  }

  delete(id: ULID): void {
    const { todoId, fileName } = decodeId(id);
    const dir = this.resolveTaskDir(todoId);
    unlinkSync(join(dir, fileName));
    for (const suffix of ['.thumb.png', '.render.png']) {
      const path = join(dir, 'thumbs', this.thumbName(id) + suffix);
      if (existsSync(path)) unlinkSync(path);
    }
    this.files?.invalidate(dir);
    this.notify({ type: 'delete', id });
  }

  rename(id: ULID, title: string): DrawingMeta | null {
    const renamed = this.renameCore(id, title);
    if (renamed) this.notify({ type: 'rename', id: renamed.id });
    return renamed;
  }

  private renameCore(id: ULID, title: string): DrawingMeta | null {
    const { todoId, fileName } = decodeId(id);
    const dir = this.resolveTaskDir(todoId);
    if (!this.get(id)) return null;
    const names = new Set(this.list(todoId).map(file => file.fileName!));
    names.delete(fileName);
    const target = allocateFileName(
      dir,
      drawingFileName(title),
      names,
      fileName,
    );
    if (target !== fileName) {
      try {
        renameSync(join(dir, fileName), join(dir, target));
      } catch {
        return this.meta(todoId, fileName);
      }
      const newId = drawingFileId(todoId, target);
      for (const suffix of ['.thumb.png', '.render.png']) {
        const old = join(dir, 'thumbs', this.thumbName(id) + suffix);
        if (!existsSync(old)) continue;
        try {
          renameSync(
            old,
            join(dir, 'thumbs', this.thumbName(newId) + suffix),
          );
        } catch {
          // Derived previews can be regenerated from the document.
        }
      }
    }
    this.files?.invalidate(dir);
    return this.meta(todoId, target);
  }

  setThumb(id: ULID, dataUrl: string): void {
    if (!this.get(id)) throw new Error('drawing_not_found');
    if (!dataUrl.startsWith(PNG_DATA_URL_PREFIX)) {
      throw new Error('invalid_thumbnail');
    }
    const { todoId } = decodeId(id);
    const dir = join(this.resolveTaskDir(todoId), 'thumbs');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, this.thumbName(id) + '.thumb.png'),
      Buffer.from(dataUrl.slice(PNG_DATA_URL_PREFIX.length), 'base64'),
    );
    this.notify({ type: 'thumbnail', id });
  }

  saveRender(id: ULID, png: Uint8Array): string {
    if (!this.get(id)) throw new Error('drawing_not_found');
    if (
      png.byteLength > 20 * 1024 * 1024 ||
      Buffer.from(png.subarray(0, 8)).toString('hex') !==
        '89504e470d0a1a0a'
    ) {
      throw new Error('绘图导出不是有效的 PNG，或图片超过 20 MB。');
    }
    const { todoId } = decodeId(id);
    const dir = join(this.resolveTaskDir(todoId), 'thumbs');
    mkdirSync(dir, { recursive: true });
    const path = join(dir, this.thumbName(id) + '.render.png');
    writeFileSync(path, png);
    this.notify({ type: 'render', id });
    return path;
  }

  private notify(mutation: DrawingStoreMutation): void {
    this.onChange?.();
    for (const listener of this.listeners) {
      try {
        listener(mutation);
      } catch {
        // Observers cannot roll back a successful filesystem mutation.
      }
    }
  }

  private thumbName(id: string): string {
    return drawingPreviewName(id);
  }

  private meta(todoId: string, fileName: string): DrawingMeta {
    const id = drawingFileId(todoId, fileName);
    const dir = this.resolveTaskDir(todoId);
    const stat = statSync(join(dir, fileName));
    const thumb = 'thumbs/' + this.thumbName(id) + '.thumb.png';
    return {
      id,
      todoId,
      fileName,
      title: fileName.slice(0, -11),
      thumbPath: existsSync(join(dir, thumb)) ? thumb : null,
      createdAt: stat.birthtimeMs,
      updatedAt: stat.mtimeMs,
    };
  }
}

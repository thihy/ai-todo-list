import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, basename } from 'node:path';

/** Content-addressed PNG storage for images exported by the application canvas. */
export class CanvasImageStore {
  constructor(private root: string, private legacyRoots: string[] = []) {}
  async saveImage(input: { data: Uint8Array; mediaType: string; name?: string }) {
    const data = Buffer.from(input.data);
    if (input.mediaType !== 'image/png' || data.length < 24 || !data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw new Error('Invalid canvas PNG');
    const attachmentId = createHash('sha256').update(data).digest('hex');
    const width = data.readUInt32BE(16), height = data.readUInt32BE(20);
    if (!width || !height) throw new Error('Invalid PNG dimensions');
    await mkdir(this.root, { recursive: true });
    await writeFile(join(this.root, attachmentId), data, { mode: 0o600 });
    return { attachmentId, mediaType: 'image/png' as const, bytes: data.length, width, height, name: input.name ? basename(input.name) : undefined };
  }
  async readImage(ref: { attachmentId: string; mediaType: string; bytes: number }, signal?: AbortSignal) {
    const hash = /^(?:sha256:)?([a-f0-9]{64})$/.exec(ref.attachmentId)?.[1];
    if (!hash) throw new Error('Invalid attachment reference');
    const paths = [join(this.root, hash), ...this.legacyRoots.map(root => join(root, 'objects', hash.slice(0, 2), hash))];
    for (const path of paths) {
      let data: Buffer;
      try { data = await readFile(path, { signal }); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue; throw error; }
      if (data.length !== ref.bytes || createHash('sha256').update(data).digest('hex') !== hash) throw new Error('Attachment integrity mismatch');
      return { ref, data };
    }
    throw new Error('Attachment bytes are unavailable');
  }
}

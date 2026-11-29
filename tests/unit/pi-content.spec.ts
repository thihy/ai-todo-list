import { describe, expect, it, vi } from 'vitest';
import type { ImageAttachmentStore, ImageAttachmentRef } from '../../packages/desktop/app/shared/ai-content';
import { piToolContent } from '../../packages/desktop/app/main/ai/pi-content';

describe('Pi tool content', () => {
  it('reads verified image bytes and preserves text order', async () => {
    const ref = { mediaType: 'image/png' } as ImageAttachmentRef;
    const readImage = vi.fn(async () => ({ ref, data: new Uint8Array([1, 2, 3]) }));
    const result = await piToolContent([{ type: 'text', text: 'image' }, { type: 'image', attachment: ref }], { readImage } as unknown as ImageAttachmentStore);
    expect(readImage).toHaveBeenCalledWith(ref, undefined);
    expect(result).toEqual([{ type: 'text', text: 'image' }, { type: 'image', data: 'AQID', mimeType: 'image/png' }]);
  });
  it('fails explicitly when image storage is unavailable', async () => {
    await expect(piToolContent([{ type: 'image', attachment: {} as ImageAttachmentRef }], undefined)).rejects.toThrow('Attachment service unavailable');
  });
});

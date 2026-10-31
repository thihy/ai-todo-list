import type { ContentBlock, ImageAttachmentStore as AttachmentStore } from '../../shared/ai-content';
import type { ImageContent, TextContent } from '@earendil-works/pi-ai';

export async function piToolContent(blocks: ContentBlock[], attachments: AttachmentStore | undefined, signal?: AbortSignal): Promise<(ImageContent | TextContent)[]> {
  const content: (ImageContent | TextContent)[] = [];
  for (const block of blocks) {
    if (block.type === 'text') content.push({ type: 'text', text: block.text });
    else if (block.type === 'image') {
      if (!attachments) throw new Error('Attachment service unavailable');
      const image = await attachments.readImage(block.attachment, signal);
      content.push({ type: 'image', data: Buffer.from(image.data).toString('base64'), mimeType: image.ref.mediaType });
    } else throw new Error(`Unsupported tool content: ${block.type}`);
  }
  return content;
}

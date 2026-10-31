import type { ReactNode } from 'react';
import type { ContentBlock, ImageAttachmentRef } from '../../../shared/ai-content';
export type AssistantBlock = {
    kind: 'text';
    text: string;
} | {
    kind: 'reasoning';
    text: string;
} | {
    kind: 'image';
    attachment: ImageAttachmentRef;
} | {
    kind: 'tool-call';
    callId: string;
    name: string;
    argsRaw: string;
} | {
    kind: 'other';
    block: unknown;
};
export interface ToolResultNode {
    kind: 'tool-result';
    seq: number;
    time: number;
    callId: string;
    parentCallId?: string;
    call: {
        name: string;
        argsRaw: string;
    } | null;
    callTime: number | null;
    content: readonly ContentBlock[];
    isError: boolean;
    error?: {
        name: string;
        code: string;
    };
    meta?: unknown;
    subCalls: readonly ToolCallBlock[];
}
export interface RunningToolCall {
    callId: string;
    parentCallId?: string;
    name: string;
    argsRaw: string;
    turn: number;
    step: number;
    time: number;
    subCalls: readonly ToolCallBlock[];
}
export type ToolCallBlock = RunningToolCall | ToolResultNode;
export interface ComposerBlock {
    readonly reason: string;
}
export type MessageImageSource = {
    readonly attachment: ImageAttachmentRef;
} | {
    readonly preview: {
        readonly url: string;
        readonly name?: string;
        readonly width?: number;
        readonly height?: number;
    };
};
export type MessageImageLoader = ((attachment: ImageAttachmentRef) => Promise<string>) & {
    peek?: (attachment: ImageAttachmentRef) => string | undefined;
};
export interface MessageImagesOwnerProps {
    images: readonly MessageImageSource[];
    loadImage: MessageImageLoader;
    align: 'start' | 'end';
    compact?: boolean;
}
export type RenderMessageImages = (owner: Omit<MessageImagesOwnerProps, 'loadImage'>) => ReactNode;
export interface ToolCallOwnerProps {
    callId: string;
    toolName: string;
    block: ToolCallBlock;
    cwd?: string | undefined;
    home?: string | undefined;
    openFile: (path: string, options?: OpenFileOptions) => void;
    loadImage: MessageImageLoader;
    inspect?: (() => void) | undefined;
}
export interface ToolTreeProps { t: TranslateNS<"conversation"> }
export interface OpenFileOptions {
    readonly line?: number;
}
export type TranslateNS<_Namespace extends string> = (key: string, values?: Record<string, string | number>) => string;
export type LocaleKeysOf<_Namespace extends string> = `tool.title.${string}`;
export interface ChatNodeOwnerProps { renderMessageImages: RenderMessageImages }
export interface ChatViewSlotProps { t: TranslateNS<'conversation'> }
export interface PropsRenderSlots<_Slot extends string> { renderSlot(name: string, props: MessageImagesOwnerProps): ReactNode }

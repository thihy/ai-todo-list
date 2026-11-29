import { useEffect, useMemo, useRef, useState } from 'react';
import {
  composeRendererContributions,
  documentPluginAvailable,
  useDocumentPluginController,
  type DocumentPluginController,
} from '@ai-todo/app-ui';
import type {
  RendererEditorEntryContribution,
  RendererToolPresentationContribution,
} from '@ai-todo/contracts';
import type {
  DocumentEditorPayload,
  DocumentEditorRegistry,
} from '@ai-todo/documents/renderer';
import type { ToolPresentationComponent } from '@ai-todo/app-ui';
import {
  clearDocumentPluginPayloadCache,
  loadDocumentPluginPayload,
  removeDocumentPluginStyles,
} from './document-plugin-loader';
import {
  composeEditorRegistry,
  composeToolPresentations,
} from './pane-adapters';

interface PayloadState {
  readonly payloads: Readonly<Record<string, DocumentEditorPayload>>;
  readonly errors: Readonly<Record<string, string>>;
  readonly loading: boolean;
}

export interface DocumentPluginRuntime {
  readonly controller: DocumentPluginController;
  readonly editors: DocumentEditorRegistry;
  readonly toolPresentations: Readonly<
    Record<string, ToolPresentationComponent>
  >;
  readonly loading: boolean;
  readonly errors: Readonly<Record<string, string>>;
}

function payloadIdOf(
  entry: RendererEditorEntryContribution | RendererToolPresentationContribution,
): string {
  return entry.payloadId ?? entry.id;
}

export function useDocumentPluginRuntime(

): DocumentPluginRuntime {
  const controller = useDocumentPluginController();
  const status = controller.status;
  const generation = controller.generation;
  const { editorEntries, toolPresentations: toolPresentationEntries } = useMemo(
    () => composeRendererContributions(
      Object.values(status?.catalog ?? {}).map(metadata => metadata.contribution),
    ),
    [status],
  );
  const payloadIds = useMemo(() => {
    const ids = new Set<string>();
    for (const entry of editorEntries) {
      const id = payloadIdOf(entry);
      if (documentPluginAvailable(status, id)) ids.add(id);
    }
    for (const entry of toolPresentationEntries) {
      const id = payloadIdOf(entry);
      if (documentPluginAvailable(status, id)) ids.add(id);
    }
    return [...ids].sort();
  }, [editorEntries, toolPresentationEntries, status]);
  const payloadKey = payloadIds.join('\u0000');
  const previousPayloadIds = useRef<readonly string[]>([]);
  const [state, setState] = useState<PayloadState>({
    payloads: {},
    errors: {},
    loading: false,
  });

  useEffect(() => {
    const currentIds = new Set(payloadIds);
    for (const payloadId of previousPayloadIds.current) {
      if (currentIds.has(payloadId)) continue;
      clearDocumentPluginPayloadCache(payloadId);
      removeDocumentPluginStyles(payloadId);
    }
    previousPayloadIds.current = payloadIds;
  }, [payloadKey]);

  useEffect(() => {
    if (!status || payloadIds.length === 0) {
      setState({ payloads: {}, errors: {}, loading: false });
      return;
    }

    let current = true;
    setState({ payloads: {}, errors: {}, loading: true });
    void Promise.all(payloadIds.map(async payloadId => {
      try {
        const payload = await loadDocumentPluginPayload(
          payloadId,
          status,
          generation,
        );
        return { payloadId, payload };
      } catch (cause) {
        return {
          payloadId,
          error: cause instanceof Error ? cause.message : String(cause),
        };
      }
    })).then(results => {
      if (!current) return;
      const payloads: Record<string, DocumentEditorPayload> = {};
      const errors: Record<string, string> = {};
      for (const result of results) {
        if ('payload' in result && result.payload) {
          payloads[result.payloadId] = result.payload;
        } else if ('error' in result && result.error) {
          errors[result.payloadId] = result.error;
        }
      }
      setState({ payloads, errors, loading: false });
    });
    return () => {
      current = false;
    };
  }, [status, generation, payloadKey]);

  const editors = useMemo(
    () => composeEditorRegistry(
      editorEntries,
      state.payloads,
      state.errors,
      status,
    ),
    [editorEntries, state, status],
  );
  const toolPresentations = useMemo(
    () => composeToolPresentations(
      toolPresentationEntries,
      state.payloads,
      status,
    ),
    [toolPresentationEntries, state.payloads, status],
  );

  return {
    controller,
    editors,
    toolPresentations,
    loading: state.loading,
    errors: state.errors,
  };
}

declare module '@bitclub.ai/opendesk-office/office-host' {
  import type { BrowserWindow, Session, WebContents, WebPreferences } from 'electron';

  export interface OpenDeskOfficeHost {
    register(): void;
    attachWindow(window: BrowserWindow): void;
    configureWebPreferences(preferences: WebPreferences): void;
    activateContents(contents: WebContents): void;
    runPresentationProgram(
      contents: WebContents,
      request: {
        program: string;
        startFrom: 'current' | 'blank';
        expectedRevision?: string;
        unsavedChanges?: 'save' | 'discard';
        outputPath?: string;
      },
    ): Promise<unknown>;
    requestCloseAll(): Promise<boolean>;
  }

  export function createOpenDeskOfficeHost(
    format: 'word' | 'sheets' | 'slides',
    options: {
      rendererFilePath: string;
      rendererDevUrl?: string;
      editorSession: Session;
      mainOutputDir: string;
      preloadPath: string;
    },
  ): Promise<OpenDeskOfficeHost>;
}

declare module '@bitclub.ai/opendesk-office/host-security' {
  export const openDeskOfficeMediaSchemes: unknown;
}

declare module '@bitclub.ai/opendesk-office/sheets-main' {
  export function authorizeMcpSheetWrite(
    webContentsId: number,
    filePath: string,
  ): void;
}

declare module '@bitclub.ai/opendesk-office/presentation-automation' {
  export const PRESENTATION_CAPABILITY_TOPICS: readonly [
    'workflow',
    'inspection',
    'slides',
    'elements',
    'images',
    'media',
    'tables',
    'charts',
    'smartart',
    'groups',
    'layout',
    'navigation',
    'animations',
    'review',
    'theme',
    'validation',
  ];

  export interface PresentationProgramRequest {
    program: string;
    startFrom: 'current' | 'blank';
    currentBytes?: Uint8Array;
    currentRevision?: string;
    expectedRevision?: string;
    unsavedChanges?: 'save' | 'discard';
  }

  export function getPresentationAutomationCapabilities(request?: {
    topics?: readonly string[];
    detail?: 'summary' | 'contract' | 'examples';
    operation?: 'read' | 'add' | 'update' | 'layout' | 'workflow';
  }): Record<string, unknown>;
}

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import JSZip from 'jszip';
import { afterEach, describe, expect, it, vi } from 'vitest';

const electron = vi.hoisted(() => {
  const api = {
    app: {
      getLocale: () => 'en',
      getPath: () => tmpdir(),
      getSystemLocale: () => 'en',
      on: vi.fn(),
      quit: vi.fn(),
    },
    BrowserWindow: class {},
    dialog: {},
    ipcMain: {
      handle: vi.fn(),
      on: vi.fn(),
      removeHandler: vi.fn(),
    },
    net: {},
    protocol: {},
    webContents: {
      fromId: () => null,
      getAllWebContents: () => [],
    },
  };
  return { ...api, default: api };
});

vi.mock('electron', () => electron);

interface PortableXlsxClientLike {
  open(path: string): Promise<{
    sheets: Array<{
      columnWidths: Array<Record<string, unknown>>;
      defaultColumnWidth: number | null;
      baseColumnWidth?: number | null;
    }>;
  }>;
  stop(): void;
}

let temporaryDirectory: string | undefined;

afterEach(async () => {
  if (temporaryDirectory) {
    await rm(temporaryDirectory, { recursive: true, force: true });
    temporaryDirectory = undefined;
  }
});

async function workbookWithColumnWidths(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    'xl/workbook.xml',
    '<?xml version="1.0" encoding="UTF-8"?>'
      + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
      + ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
      + '<sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>',
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    '<?xml version="1.0" encoding="UTF-8"?>'
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
      + '</Relationships>',
  );
  zip.file(
    'xl/worksheets/sheet1.xml',
    '<?xml version="1.0" encoding="UTF-8"?>'
      + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
      + '<sheetFormatPr baseColWidth="8" defaultColWidth="9.140625"/>'
      + '<cols>'
      + '<col min="1" max="1" width="18.7109375" customWidth="1"/>'
      + '<col min="3" max="4" width="12" hidden="1" outlineLevel="2" collapsed="1"/>'
      + '</cols><sheetData/></worksheet>',
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}

describe('GenOffice portable workbook open', () => {
  it('hydrates saved worksheet column widths after the post-save session rebuild', async () => {
    // @ts-expect-error The patched package exposes its portable client for this regression test.
    const sheetsMain = (await import('@bitclub.ai/opendesk-office/sheets-main')) as unknown as {
      PortableXlsxClient: new () => PortableXlsxClientLike;
    };
    const { PortableXlsxClient } = sheetsMain;
    temporaryDirectory = await mkdtemp(join(tmpdir(), 'genoffice-column-width-'));
    const workbookPath = join(temporaryDirectory, 'column-widths.xlsx');
    await writeFile(workbookPath, await workbookWithColumnWidths());

    const client = new PortableXlsxClient();
    try {
      const opened = await client.open(workbookPath);
      expect(opened.sheets[0]).toMatchObject({
        defaultColumnWidth: 9.140625,
        baseColumnWidth: 8,
        columnWidths: [
          {
            startColumn: 0,
            endColumn: 0,
            width: 18.7109375,
            hidden: false,
          },
          {
            startColumn: 2,
            endColumn: 3,
            width: 12,
            hidden: true,
            outlineLevel: 2,
            collapsed: true,
          },
        ],
      });
    } finally {
      client.stop();
    }
  });
});

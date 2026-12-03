import { readFileSync } from 'node:fs';
import JSZip from 'jszip';

const office = 'http://schemas.openxmlformats.org';
const relationships = `${office}/officeDocument/2006/relationships`;
const parts = {
  docx: {
    path: 'word/document.xml',
    type: 'wordprocessingml.document',
    xml: `<w:document xmlns:w="${office}/wordprocessingml/2006/main"><w:body><w:p/><w:sectPr/></w:body></w:document>`,
  },
  xlsx: {
    path: 'xl/workbook.xml',
    type: 'spreadsheetml.sheet',
    xml: `<workbook xmlns="${office}/spreadsheetml/2006/main" xmlns:r="${relationships}"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  },
  pptx: {
    path: 'ppt/presentation.xml',
    type: 'presentationml.presentation',
    xml: `<p:presentation xmlns:p="${office}/presentationml/2006/main" xmlns:r="${relationships}"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
  },
} as const;

export const officeFileTypes = [
  { kind: 'docx', label: 'Word 文档', fileExtensions: ['.docx'] },
  { kind: 'xlsx', label: 'Excel 工作簿', fileExtensions: ['.xlsx'] },
  { kind: 'pptx', label: 'PowerPoint 演示文稿', fileExtensions: ['.pptx'] },
].map(type => ({ ...type, atomicWrite: true, supportsVersionDescription: false }));

export function isOfficeKind(kind: string | undefined): kind is keyof typeof parts {
  return kind !== undefined && Object.hasOwn(parts, kind);
}

export async function readOfficePayload(format: keyof typeof parts, content: string): Promise<Buffer> {
  const bytes = Buffer.from(content, 'base64');
  if (bytes.toString('base64') !== content) throw new Error('Office 文档编码无效');
  const archive = await JSZip.loadAsync(bytes);
  if (!archive.file(parts[format].path)) throw new Error('Office 文件与文档类型不匹配');
  return bytes;
}

export async function readPptxTemplate(path: string): Promise<Buffer> {
  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch {
    throw new Error('PPT 模板不存在或无法读取，请在设置中重新选择。');
  }
  let archive: JSZip;
  try {
    archive = await JSZip.loadAsync(bytes);
  } catch {
    throw new Error('所选文件不是有效的 PowerPoint 文件。');
  }
  if (!archive.file(parts.pptx.path)) {
    throw new Error('所选文件不是有效的 PowerPoint 文件。');
  }
  return bytes;
}

export async function createOfficeTemplate(format: keyof typeof parts): Promise<Buffer> {
  const zip = new JSZip();
  const part = parts[format];
  const overrides: string[] = [];
  const addPart = (path: string, type: string, xml: string) => {
    overrides.push(`<Override PartName="/${path}" ContentType="application/vnd.openxmlformats-officedocument.${type}+xml"/>`);
    zip.file(path, xml);
  };
  const addRelationship = (path: string, type: string, target: string) => {
    zip.file(path, `<Relationships xmlns="${office}/package/2006/relationships"><Relationship Id="rId1" Type="${relationships}/${type}" Target="${target}"/></Relationships>`);
  };
  addPart(part.path, `${part.type}.main`, part.xml);
  // 根关系定位文档主部件，工作表和幻灯片则通过各自主部件的关系加载。
  addRelationship('_rels/.rels', 'officeDocument', part.path);
  if (format === 'xlsx') {
    addRelationship('xl/_rels/workbook.xml.rels', 'worksheet', 'worksheets/sheet1.xml');
    addPart('xl/worksheets/sheet1.xml', 'spreadsheetml.worksheet', `<worksheet xmlns="${office}/spreadsheetml/2006/main"><sheetData/></worksheet>`);
  }
  if (format === 'pptx') {
    addRelationship('ppt/_rels/presentation.xml.rels', 'slide', 'slides/slide1.xml');
    addPart('ppt/slides/slide1.xml', 'presentationml.slide', `<p:sld xmlns:p="${office}/presentationml/2006/main" xmlns:a="${office}/drawingml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`);
  }
  zip.file('[Content_Types].xml', `<Types xmlns="${office}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>${overrides.join('')}</Types>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}

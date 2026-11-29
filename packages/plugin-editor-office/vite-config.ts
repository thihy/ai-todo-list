import {
  createOpenDeskOfficeSlidesViteAliases,
  createOpenDeskOfficeSheetsRendererViteConfig,
} from '@bitclub.ai/opendesk-office/vite';
import { fileURLToPath } from 'node:url';

const formats = ['word', 'sheets', 'slides'];
const entries = (suffix: string) => Object.fromEntries(formats.map(format => [
  `office-${format}`,
  fileURLToPath(new URL(`./src/${format}${suffix}`, import.meta.url)),
]));

export const officePreloads = entries('-preload.ts');
export const officeHost = fileURLToPath(new URL('./src/host.ts', import.meta.url));
export const officePages = Object.fromEntries(formats.map(format => [
  `office-${format}`,
  fileURLToPath(new URL(`../desktop/app/renderer/office-${format}.html`, import.meta.url)),
]));
export const officeAliases = createOpenDeskOfficeSlidesViteAliases();
export const officeRenderer = createOpenDeskOfficeSheetsRendererViteConfig();

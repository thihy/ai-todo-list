import { copyFile, mkdir, readdir } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';

const subdirectory = process.argv[2] ?? 'renderer';
const source = resolve('src', subdirectory);
const output = resolve('dist', subdirectory);

async function copyStyles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      await copyStyles(path);
    } else if (entry.isFile() && entry.name.endsWith('.css')) {
      const target = join(output, relative(source, path));
      await mkdir(dirname(target), { recursive: true });
      await copyFile(path, target);
    }
  }
}

await copyStyles(source);

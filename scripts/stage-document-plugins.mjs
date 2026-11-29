import { createHash } from 'node:crypto';
import {
  mkdir,
  readFile,
  readdir,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import JSZip from 'jszip';

const root = fileURLToPath(new URL('../', import.meta.url));
const renderer = resolve(root, 'out/renderer');
const stage = resolve(root, 'out/document-plugins');
const thin = process.argv.includes('--thin');
const dist = resolve(root, 'dist');
const manifest = JSON.parse(await readFile(join(renderer, '.vite/manifest.json'), 'utf8'));
const app = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const packagesRoot = resolve(root, 'packages');
const plugins = {};
await rm(stage, { recursive: true, force: true });
for (const entry of await readdir(packagesRoot, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const packagePath = join(packagesRoot, entry.name, 'package.json');
  let packageManifest;
  try {
    packageManifest = JSON.parse(await readFile(packagePath, 'utf8'));
  } catch {
    continue;
  }
  const documentPlugin = packageManifest.todoPackage?.documentPlugin;
  if (!documentPlugin) continue;
  if (
    typeof documentPlugin.id !== 'string' ||
    typeof documentPlugin.rendererEntry !== 'string' ||
    typeof documentPlugin.sourceEntry !== 'string'
  ) {
    throw new Error(`Incomplete document plugin manifest: ${packageManifest.name}`);
  }
  if (plugins[documentPlugin.id]) {
    throw new Error(`Duplicate document plugin id: ${documentPlugin.id}`);
  }
  const manifestEntries = Object.entries(manifest).filter(
    ([, chunk]) => chunk.name === documentPlugin.rendererEntry,
  );
  if (manifestEntries.length !== 1) {
    throw new Error(
      `Renderer entry ${documentPlugin.rendererEntry} resolved to ${manifestEntries.length} chunks`,
    );
  }
  const publicFiles = [];
  const pages = documentPlugin.pages ?? [];
  for (const page of pages) {
    if (!manifest[page]?.isEntry) throw new Error('Missing plugin page: ' + page);
    publicFiles.push(page);
  }
  for (const directory of documentPlugin.publicDirectories ?? []) {
    publicFiles.push(...await filesUnder(directory));
  }
  publicFiles.push(...(documentPlugin.publicFiles ?? []));
  const packageFiles = [];
  for (const path of documentPlugin.packageResources ?? []) {
    const absolute = join(packagesRoot, entry.name, path);
    for (const file of await filesUnderAbsolute(absolute)) {
      packageFiles.push({
        source: join(absolute, file),
        target: join(path, file).replaceAll('\\', '/'),
      });
    }
  }
  const manifestPath = packageManifest.exports?.['./manifest']?.import;
  const contributionModule = await import(pathToFileURL(
    resolve(packagesRoot, entry.name, manifestPath),
  ).href);
  const contribution = contributionModule[documentPlugin.manifestExport];
  if (!contribution?.pluginId || !documentPlugin.display?.name) {
    throw new Error('Missing document plugin metadata: ' + documentPlugin.id);
  }
  plugins[documentPlugin.id] = {
    contribution,
    display: documentPlugin.display,
    packageName: packageManifest.name,
    packageVersion: packageManifest.version,
    entry: manifestEntries[0][0],
    pages,
    publicFiles,
    packageFiles,
    capabilities: documentPlugin.capabilities ?? null,
  };
}
if (Object.keys(plugins).length === 0) {
  throw new Error('No document plugin packages were discovered.');
}
const entries = new Set(Object.values(plugins).flatMap(plugin => [plugin.entry, ...plugin.pages]));

async function filesUnder(path) {
  const contents = await readdir(join(renderer, path), { withFileTypes: true });
  const files = await Promise.all(contents.map(entry => {
    const child = path + '/' + entry.name;
    return entry.isDirectory() ? filesUnder(child) : child;
  }));
  return files.flat();
}

async function filesUnderAbsolute(path) {
  const contents = await readdir(path, { withFileTypes: true });
  const files = await Promise.all(contents.map(entry =>
    entry.isDirectory()
      ? filesUnderAbsolute(join(path, entry.name)).then(children =>
          children.map(child => entry.name + '/' + child))
      : [entry.name]));
  return files.flat();
}

function collect(roots, blocked = new Set()) {
  const visited = new Set();
  const files = new Set();
  function visit(key) {
    if (visited.has(key) || blocked.has(key)) return;
    visited.add(key);
    const chunk = manifest[key];
    if (!chunk) throw new Error('Missing renderer manifest entry: ' + key);
    for (const file of [chunk.file, ...(chunk.css ?? []), ...(chunk.assets ?? [])]) files.add(file);
    for (const dependency of [...(chunk.imports ?? []), ...(chunk.dynamicImports ?? [])]) visit(dependency);
  }
  for (const key of roots) visit(key);
  return files;
}

const host = collect(Object.keys(manifest).filter(key => manifest[key].isEntry), entries);
const plan = {};
for (const [id, plugin] of Object.entries(plugins)) {
  const roots = new Set([plugin.entry, ...plugin.pages]);
  const otherEntries = new Set([...entries].filter(entry => !roots.has(entry)));
  const files = [...new Set([
    ...collect(roots, otherEntries),
    ...plugin.publicFiles,
    ...plugin.packageFiles.map(file => file.target),
  ])]
    .filter(file => !host.has(file))
    .sort();
  if (!files.includes(manifest[plugin.entry].file)) {
    throw new Error('Plugin entry is part of the host: ' + id);
  }
  const destination = join(stage, id);
  let bytes = 0;
  const sha256 = {};
  const archive = thin ? new JSZip() : null;
  for (const file of files) {
    const packageFile = plugin.packageFiles.find(item => item.target === file);
    const source = await readFile(
      packageFile?.source ?? join(renderer, file),
    );
    const target = join(destination, file);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, source);
    archive?.file(id + '/' + file, source);
    bytes += source.length;
    sha256[file] = createHash('sha256').update(source).digest('hex');
  }
  plan[id] = {
    schemaVersion: 1,
    id,
    version: app.version,
    hostVersion: app.version,
    packageName: plugin.packageName,
    packageVersion: plugin.packageVersion,
    entry: manifest[plugin.entry].file,
    files,
    bytes,
    sha256,
    capabilities: plugin.capabilities,
    contribution: plugin.contribution,
    display: plugin.display,
    packageResources: plugin.packageFiles.map(file => file.target),
  };
  const metadata = JSON.stringify({ id, ...plan[id] }, null, 2) + '\n';
  await writeFile(join(destination, 'manifest.json'), metadata);
  if (archive) {
    archive.file(id + '/manifest.json', metadata);
    await mkdir(dist, { recursive: true });
    await writeFile(join(dist, `ai-todo-list-plugin-${id}-${app.version}.zip`),
      await archive.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
  }
  console.log(id + ': ' + files.length + ' files, ' + bytes + ' bytes');
}
await writeFile(join(stage, 'manifest.json'), JSON.stringify(plan, null, 2) + '\n');
if (thin) {
  const packageResources = new Set(Object.values(plan).flatMap(plugin =>
    plugin.packageResources));
  const optionalFiles = new Set(Object.values(plan).flatMap(plugin =>
    plugin.files.filter(file => !packageResources.has(file))));
  for (const file of optionalFiles) await unlink(join(renderer, file));
  const inventory = Object.fromEntries(Object.entries(plan).map(([id, payload]) => {
    const { contribution, display, ...assets } = payload;
    const metadata = JSON.stringify({ ...display, contribution });
    return [id, {
      ...assets,
      metadataSha256: createHash('sha256').update(metadata).digest('hex'),
    }];
  }));
  await writeFile(join(renderer, 'document-plugin-inventory.json'), JSON.stringify(inventory));
  for (const file of optionalFiles) {
    await readFile(join(renderer, file)).then(
      () => {
        throw new Error('Optional plugin file remains in the base renderer bundle: ' + file);
      },
      () => undefined,
    );
  }
  // Every remaining host dependency must resolve without either plugin.
  for (const file of host) await readFile(join(renderer, file));
}

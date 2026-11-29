import { readdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = resolve(SCRIPT_DIR, '..');
const INTERNAL_SCOPE = '@ai-todo/';
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);
const SKIPPED_DIRS = new Set(['.git', 'coverage', 'dist', 'node_modules', 'out']);
const BUILTINS = new Set(builtinModules.map(name => name.replace(/^node:/, '')));

function toPosix(path) {
  return path.split(sep).join('/');
}

function packageNameFromSpecifier(specifier) {
  if (!specifier.startsWith(INTERNAL_SCOPE)) return null;
  const [scope, name] = specifier.split('/');
  return `${scope}/${name}`;
}

function isBuiltinSpecifier(specifier) {
  return specifier.startsWith('node:') || BUILTINS.has(specifier);
}

function packageSurface(name, manifest, subpath = '') {
  const entry = subpath ? `./${subpath}` : '.';
  const configuredEntry = manifest.todoPackage?.surfaces?.[entry];
  if (
    configuredEntry === 'contracts' ||
    configuredEntry === 'main' ||
    configuredEntry === 'renderer' ||
    configuredEntry === 'protocol'
  ) {
    return configuredEntry;
  }
  if (subpath === 'renderer' && manifest.todoPackage?.rendererSource) {
    return 'renderer';
  }
  const configured = manifest.todoPackage?.surface;
  if (
    configured === 'contracts' ||
    configured === 'main' ||
    configured === 'renderer' ||
    configured === 'protocol'
  ) {
    return configured;
  }
  if (name === '@ai-todo/contracts') return 'contracts';
  if (name === '@ai-todo/app-ui' || name.startsWith('@ai-todo/editor-')) return 'renderer';
  return 'main';
}

function fileSurface(pkg, file) {
  const mainSource = pkg.manifest.todoPackage?.mainSource;
  if (typeof mainSource === 'string') {
    const mainDir = resolve(pkg.dir, mainSource);
    if (file === mainDir || file.startsWith(`${mainDir}${sep}`)) return 'main';
  }
  const protocolSource = pkg.manifest.todoPackage?.protocolSource;
  if (typeof protocolSource === 'string') {
    const protocolDir = resolve(pkg.dir, protocolSource);
    if (file === protocolDir || file.startsWith(`${protocolDir}${sep}`)) return 'protocol';
  }
  const rendererSource = pkg.manifest.todoPackage?.rendererSource;
  if (typeof rendererSource !== 'string') return pkg.surface;
  const rendererDir = resolve(pkg.dir, rendererSource);
  return file === rendererDir || file.startsWith(`${rendererDir}${sep}`)
    ? 'renderer'
    : pkg.surface;
}

function declaredDependencies(manifest) {
  return {
    ...manifest.dependencies,
    ...manifest.optionalDependencies,
    ...manifest.peerDependencies,
    ...manifest.devDependencies,
  };
}

function runtimeDependencies(manifest) {
  return {
    ...manifest.dependencies,
    ...manifest.optionalDependencies,
    ...manifest.peerDependencies,
  };
}

function exportAllows(manifest, subpath) {
  if (!subpath) return true;
  const exports = manifest.exports;
  if (typeof exports === 'string') return false;
  if (!exports || typeof exports !== 'object') return false;
  return Object.hasOwn(exports, `./${subpath}`);
}

function extractModuleSpecifiers(source, fileName) {
  const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const specifiers = [];

  const add = node => {
    if (node && ts.isStringLiteralLike(node)) specifiers.push(node.text);
  };

  const visit = node => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      add(node.moduleSpecifier);
    } else if (ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)) {
      add(node.moduleReference.expression);
    } else if (ts.isCallExpression(node)) {
      const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require';
      if ((isDynamicImport || isRequire) && node.arguments.length === 1) {
        add(node.arguments[0]);
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return specifiers;
}

async function listSourceFiles(directory) {
  if (!existsSync(directory)) return [];
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (SKIPPED_DIRS.has(entry.name)) continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...await listSourceFiles(path));
    } else if (entry.isFile() && SOURCE_EXTENSIONS.has(extname(entry.name))) {
      files.push(path);
    }
  }
  return files;
}

async function discoverPackages(root) {
  const packagesDir = join(root, 'packages');
  if (!existsSync(packagesDir)) return [];
  const entries = await readdir(packagesDir, { withFileTypes: true });
  const packages = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || SKIPPED_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
    const packageDir = join(packagesDir, entry.name);
    const manifestPath = join(packageDir, 'package.json');
    if (!existsSync(manifestPath)) continue;
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    if (typeof manifest.name !== 'string') continue;
    packages.push({
      dir: packageDir,
      manifest,
      manifestPath,
      name: manifest.name,
      surface: packageSurface(manifest.name, manifest),
    });
  }
  return packages;
}

function findOwningPackage(packages, file) {
  return packages.find(pkg => file === pkg.dir || file.startsWith(`${pkg.dir}${sep}`));
}

function resolveRelativePackage(packages, importer, specifier) {
  if (!specifier.startsWith('.')) return null;
  const resolved = resolve(dirname(importer), specifier);
  return findOwningPackage(packages, resolved) ?? null;
}

function findDependencyCycle(packages) {
  const packageByName = new Map(packages.map(pkg => [pkg.name, pkg]));
  const adjacency = new Map();
  for (const pkg of packages) {
    const targets = Object.keys(runtimeDependencies(pkg.manifest))
      .filter(name => packageByName.has(name));
    adjacency.set(pkg.name, targets);
  }

  const visiting = new Set();
  const visited = new Set();
  const path = [];

  const visit = name => {
    if (visiting.has(name)) {
      const start = path.indexOf(name);
      return [...path.slice(start), name];
    }
    if (visited.has(name)) return null;
    visiting.add(name);
    path.push(name);
    for (const target of adjacency.get(name) ?? []) {
      const cycle = visit(target);
      if (cycle) return cycle;
    }
    path.pop();
    visiting.delete(name);
    visited.add(name);
    return null;
  };

  for (const pkg of packages) {
    const cycle = visit(pkg.name);
    if (cycle) return cycle;
  }
  return null;
}

export async function checkWorkspace(root = DEFAULT_ROOT) {
  const packages = await discoverPackages(root);
  const packageByName = new Map(packages.map(pkg => [pkg.name, pkg]));
  const errors = [];

  for (const pkg of packages) {
    const dependencies = declaredDependencies(pkg.manifest);
    const files = await listSourceFiles(join(pkg.dir, 'src'));
    for (const file of files) {
      const source = await readFile(file, 'utf8');
      const display = toPosix(relative(root, file));
      const importerSurface = fileSurface(pkg, file);
      for (const specifier of extractModuleSpecifiers(source, file)) {
        const targetPackageName = packageNameFromSpecifier(specifier);
        const targetPackage = targetPackageName ? packageByName.get(targetPackageName) : null;
        const targetSubpath = targetPackage
          ? specifier.slice(targetPackage.name.length + 1)
          : '';
        const targetSurface = targetPackage
          ? packageSurface(
              targetPackage.name,
              targetPackage.manifest,
              targetSubpath,
            )
          : null;

        if (targetPackage) {
          if (!exportAllows(targetPackage.manifest, targetSubpath)) {
            errors.push(`${display}: deep import "${specifier}" is not exported by ${targetPackage.name}`);
          }
          if (!Object.hasOwn(dependencies, targetPackage.name)) {
            errors.push(`${display}: package dependency "${targetPackage.name}" is not declared`);
          }
          if (
            importerSurface === 'renderer' &&
            targetPackage.manifest.todoPackage?.rendererFeature === true &&
            targetPackage.name !== pkg.name
          ) {
            errors.push(
              `${display}: renderer feature ${pkg.name} cannot import another feature package "${targetPackage.name}"`,
            );
          }
          if (importerSurface === 'renderer' && targetSurface === 'main') {
            errors.push(
              `${display}: renderer package ${pkg.name} cannot import privileged module "${specifier}"`,
            );
          }
        }

        const relativeTarget = resolveRelativePackage(packages, file, specifier);
        if (relativeTarget && relativeTarget.name !== pkg.name) {
          errors.push(`${display}: relative import "${specifier}" crosses into ${relativeTarget.name}`);
        }
        if (
          importerSurface === 'renderer' &&
          relativeTarget?.name === pkg.name &&
          fileSurface(pkg, resolve(dirname(file), specifier)) === 'main'
        ) {
          errors.push(
            `${display}: renderer package ${pkg.name} cannot import privileged module "${specifier}"`,
          );
        }

        if (importerSurface === 'renderer') {
          const privileged = specifier === 'electron' ||
            specifier.startsWith('@main') ||
            specifier.startsWith('@ai-todo/platform') ||
            specifier.startsWith('@ai-todo/desktop') ||
            isBuiltinSpecifier(specifier);
          if (privileged) {
            errors.push(`${display}: renderer package ${pkg.name} cannot import privileged module "${specifier}"`);
          }
        }

        if (importerSurface === 'contracts') {
          const forbidden = specifier === 'electron' ||
            specifier === 'react' ||
            specifier.startsWith('@ai-todo/') ||
            specifier.startsWith('@deepseek-ai/cordis') ||
            isBuiltinSpecifier(specifier);
          if (forbidden) {
            errors.push(`${display}: contracts package cannot import runtime module "${specifier}"`);
          }
        }

        if (importerSurface === 'protocol') {
          const forbidden = specifier === 'electron' ||
            specifier.startsWith('@earendil-works/') ||
            specifier.startsWith('@ai-todo/platform') ||
            specifier.startsWith('@ai-todo/desktop') ||
            isBuiltinSpecifier(specifier) ||
            targetSurface === 'main' ||
            targetSurface === 'renderer';
          if (forbidden) {
            errors.push(
              `${display}: protocol package ${pkg.name} cannot import runtime implementation "${specifier}"`,
            );
          }
        }
      }
    }
  }

  const cycle = findDependencyCycle(packages);
  if (cycle) errors.push(`workspace dependency cycle: ${cycle.join(' -> ')}`);
  return [...new Set(errors)];
}

async function main() {
  const rootIndex = process.argv.indexOf('--root');
  const root = rootIndex >= 0 ? resolve(process.argv[rootIndex + 1]) : DEFAULT_ROOT;
  const errors = await checkWorkspace(root);
  if (errors.length) {
    console.error('Package boundary check failed:');
    for (const error of errors) console.error(`- ${error}`);
    process.exitCode = 1;
    return;
  }
  console.log('Package boundaries are valid.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}

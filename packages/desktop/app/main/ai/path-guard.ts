import * as path from 'node:path';
import * as fs from 'node:fs';

export function isWithinWorkspace(workspace: string, requested: string): boolean {
  if (!workspace || !requested) return false;
  // `path.resolve(workspace, requested)` resolves relative paths against the
  // workspace; absolute paths are taken as-is.
  const resolved = path.resolve(workspace, requested);
  const realWorkspace = safeRealpath(workspace);
  if (realWorkspace === null) return false;
  // Try realpath first to follow symlinks / junctions / long-short aliases.
  // If the path doesn't exist yet (write targets, fresh-workspace reads),
  // fall back to the resolved path 閳?the file can't be a symlink yet because
  // it doesn't exist.
  // Resolve the deepest existing ancestor as well: a missing file below an
  // existing junction must not fall back to the unchecked lexical prefix.
  const realResolved = resolveWithAncestors(resolved);
  return realResolved !== null && isContained(realWorkspace, realWorkspace, realResolved);
}

function resolveWithAncestors(target: string): string | null {
  try {
    return fs.realpathSync.native(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null;
    // A dangling symlink exists lexically; never reinterpret it as a missing
    // ordinary path whose parent can grant access.
    try { if (fs.lstatSync(target).isSymbolicLink()) return null; } catch { /* missing */ }
    const parent = path.dirname(target);
    if (parent === target) return null;
    const realParent = resolveWithAncestors(parent);
    return realParent === null ? null : path.join(realParent, path.basename(target));
  }
}

/** Pure containment decision, split out so it can be tested without a real
 *  symlink: creating one needs Developer Mode/admin on Windows, and the bug it
 *  guards only reproduces where `os.tmpdir()` sits behind a symlink.
 *
 *  `realWorkspace` is the workspace after `realpathSync.native`; `realResolved`
 *  is the requested path, realpath'd when it exists and left as the
 *  `path.resolve` output when it does not.
 *
 *  Both the realpath form AND the raw form of the workspace are accepted. That
 *  second comparison is load-bearing: on macOS `os.tmpdir()` is
 *  `/var/folders/...` while its realpath is `/private/var/folders/...`, so for a
 *  not-yet-existing file `realResolved` still carries the unresolved prefix and
 *  comparing against `realWorkspace` alone would reject a legitimate
 *  in-workspace path. Accepting the raw prefix cannot widen the boundary:
 *  `realResolved` is still an absolute, `..`-free path, so neither a `../`
 *  escape nor a sibling directory satisfies either prefix test. */
export function isContained(
  rawWorkspace: string,
  realWorkspace: string,
  realResolved: string,
): boolean {
  return (
    pathEquals(realWorkspace, realResolved)
    || pathStartsWith(realResolved, realWorkspace + path.sep)
    || pathEquals(rawWorkspace, realResolved)
    || pathStartsWith(realResolved, path.resolve(rawWorkspace) + path.sep)
  );
}

/** `realpathSync.native` may throw for non-existent files. We swallow ENOENT
 *  (and any other I/O error) and let the caller fall back to `path.resolve`.
 *  A non-existent path cannot be a symlink to outside the workspace (no
 *  symlink exists to follow). */
function safeRealpath(p: string): string | null {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return null;
  }
}

/** Path equality that respects the platform's case sensitivity.
 *  Windows: case-insensitive. POSIX: case-sensitive. */
function pathEquals(a: string, b: string): boolean {
  return process.platform === 'win32'
    ? a.toLowerCase() === b.toLowerCase()
    : a === b;
}

/** `String.prototype.startsWith` doesn't respect platform case rules. We
 *  use a case-folded comparison on win32 so `/Workspace/foo` correctly
 *  matches the workspace `/workspace` prefix. */
function pathStartsWith(a: string, prefix: string): boolean {
  if (process.platform === 'win32') {
    return a.toLowerCase().startsWith(prefix.toLowerCase());
  }
  return a.startsWith(prefix);
}

export function extractStringPath(
  args: unknown,
  keys: ReadonlyArray<string>,
): string | undefined {
  if (typeof args !== 'object' || args === null) return undefined;
  const rec = args as Record<string, unknown>;
  for (const k of keys) {
    const v = rec[k];
    if (typeof v === 'string' && v.length > 0) return v;
  }
  return undefined;
}

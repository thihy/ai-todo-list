type ExitGuard = () => Promise<boolean>;

let activeGuard: ExitGuard | undefined;
let pending: Promise<boolean> | undefined;

export function registerDocumentEditorExitGuard(guard: ExitGuard): () => void {
  activeGuard = guard;
  return () => {
    if (activeGuard === guard) activeGuard = undefined;
  };
}

export function allowDocumentEditorExit(
  options: { preserveEditors?: boolean } = {},
): Promise<boolean> {
  if (options.preserveEditors) return Promise.resolve(true);
  if (pending) return pending;
  if (!activeGuard) return Promise.resolve(true);
  pending = activeGuard().finally(() => { pending = undefined; });
  return pending;
}

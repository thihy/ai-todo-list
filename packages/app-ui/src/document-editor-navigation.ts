type ExitGuard = () => Promise<boolean>;

let activeGuard: ExitGuard | undefined;
let pending: Promise<boolean> | undefined;

export function registerDocumentEditorExitGuard(guard: ExitGuard): () => void {
  activeGuard = guard;
  return () => {
    if (activeGuard === guard) activeGuard = undefined;
  };
}

export function allowDocumentEditorExit(): Promise<boolean> {
  if (pending) return pending;
  if (!activeGuard) return Promise.resolve(true);
  pending = activeGuard().finally(() => { pending = undefined; });
  return pending;
}

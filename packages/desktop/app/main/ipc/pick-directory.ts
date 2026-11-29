import { dialog, type BrowserWindow, type OpenDialogOptions } from 'electron';

export async function pickDirectory(
  owner: BrowserWindow | null,
  options: Pick<OpenDialogOptions, 'title' | 'defaultPath'>,
  allowCreate = false,
): Promise<string | null> {
  const properties: OpenDialogOptions['properties'] = ['openDirectory'];
  if (allowCreate) properties.push('createDirectory');
  const dialogOptions = { ...options, properties };
  const result = owner
    ? await dialog.showOpenDialog(owner, dialogOptions)
    : await dialog.showOpenDialog(dialogOptions);
  if (result.canceled) return null;
  const [path] = result.filePaths;
  if (result.filePaths.length !== 1 || !path) throw new Error('请一次选择一个目录。');
  return path;
}

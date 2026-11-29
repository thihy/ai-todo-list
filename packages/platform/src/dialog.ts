import type {
  BrowserWindow,
  Dialog,
  MessageBoxOptions,
  MessageBoxReturnValue,
  OpenDialogOptions,
  OpenDialogReturnValue,
  SaveDialogOptions,
  SaveDialogReturnValue,
} from 'electron';

export function showOpenDialog(
  dialog: Dialog,
  owner: BrowserWindow | null,
  options: OpenDialogOptions,
): Promise<OpenDialogReturnValue> {
  return owner
    ? dialog.showOpenDialog(owner, options)
    : dialog.showOpenDialog(options);
}

export function showSaveDialog(
  dialog: Dialog,
  owner: BrowserWindow | null,
  options: SaveDialogOptions,
): Promise<SaveDialogReturnValue> {
  return owner
    ? dialog.showSaveDialog(owner, options)
    : dialog.showSaveDialog(options);
}

export function showMessageBox(
  dialog: Dialog,
  owner: BrowserWindow | null,
  options: MessageBoxOptions,
): Promise<MessageBoxReturnValue> {
  return owner
    ? dialog.showMessageBox(owner, options)
    : dialog.showMessageBox(options);
}

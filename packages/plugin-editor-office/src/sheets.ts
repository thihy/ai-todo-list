import { bootstrapOpenDeskOfficeSheetsEditor } from '@bitclub.ai/opendesk-office/sheets-renderer';

void bootstrapOpenDeskOfficeSheetsEditor().catch(error => {
  console.error(error);
  document.getElementById('root')!.textContent = 'Office 编辑器加载失败';
});

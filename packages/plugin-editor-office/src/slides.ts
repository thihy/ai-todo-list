import { bootstrapOpenDeskOfficeSlidesEditor } from '@bitclub.ai/opendesk-office/renderer';

void bootstrapOpenDeskOfficeSlidesEditor().catch(error => {
  console.error(error);
  document.getElementById('root')!.textContent = 'Office 编辑器加载失败';
});

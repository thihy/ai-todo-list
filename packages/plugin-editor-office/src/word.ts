import { bootstrapOpenDeskOfficeWordEditor } from '@bitclub.ai/opendesk-office/word-renderer';

void bootstrapOpenDeskOfficeWordEditor().catch(error => {
  console.error(error);
  document.getElementById('root')!.textContent = 'Office 编辑器加载失败';
});

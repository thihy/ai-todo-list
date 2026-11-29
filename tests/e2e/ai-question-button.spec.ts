import { expect, test } from '@playwright/test';
import { createServer } from 'node:http';
import { launchApp, openAiPane } from './helpers';

test('the question submit button uses the theme accent before and after an answer is selected', async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ data: [] }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await openAiPane(win);
    const conversationId = await win.evaluate(async (port) => {
      await window.todoList.settings.set({
        provider: 'custom',
        customProviderId: 'question-button-test',
        customProviders: [{
          id: 'question-button-test', name: 'Question button test', protocol: 'openai',
          baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'fixture', model: 'fixture',
        }],
      });
      const result = await window.todoList.conversation.create({ title: '提问按钮验证' });
      if (!result.ok) throw Error(result.message);
      return result.data.conversation.id;
    }, port);
    await win.reload();
    await openAiPane(win);
    await expect(win.getByText('提问按钮验证', { exact: true })).toBeVisible();
    await app.evaluate(({ BrowserWindow }, conversationId) => {
      const main = BrowserWindow.getAllWindows().find(window => !window.webContents.getURL().includes('#/compact'))!;
      main.webContents.send('ai:user-question-request', {
        reqId: 'question-button-test',
        invocationId: '',
        conversationId,
        questions: [{ id: 'color', question: '选择颜色', options: [{ label: '蓝色' }] }],
      });
    }, conversationId);
    const card = win.getByRole('region', { name: 'AI 询问' });
    const submit = card.getByRole('button', { name: '提交答案' });
    const matchesAccent = (token: string) => submit.evaluate((button, token) => {
      const probe = document.createElement('span');
      probe.style.backgroundColor = `var(${token})`;
      button.appendChild(probe);
      const matches = getComputedStyle(button).backgroundColor === getComputedStyle(probe).backgroundColor;
      probe.remove();
      return matches;
    }, token);
    await expect(submit).toBeDisabled();
    await submit.hover();
    await expect.poll(() => matchesAccent('--accent-primary')).toBe(true);
    await card.getByRole('radio', { name: '蓝色' }).click();
    await expect(submit).toBeEnabled();
    await expect.poll(() => matchesAccent('--accent-primary')).toBe(true);
    await submit.hover();
    await expect.poll(() => matchesAccent('--accent-primary-strong')).toBe(true);
    await card.screenshot({ path: test.info().outputPath('question-submit-button.png') });
  } finally {
    await app.close();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

/**
 * Append the user-configured prompt to the application prompt for one turn.
 * The built-in prompt remains first so tool contracts and safety rules keep
 * their normal position; clearing the setting restores the built-in prompt.
 */
export function appendConfiguredSystemPrompt(
  basePrompt: string,
  configuredPrompt: string,
): string {
  const prompt = configuredPrompt.trim();
  if (!prompt) return basePrompt;
  const base = basePrompt.trimEnd();
  const section = `## 用户自定义系统提示词\n\n${prompt}`;
  return base ? `${base}\n\n${section}` : section;
}

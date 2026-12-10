/**
 * Resolve the fixed Pi Agent persona. An empty override means "use built-in".
 */
export function resolvePiAgentSystemPrompt(
  defaultPrompt: string,
  overridePrompt: string,
): string {
  return overridePrompt.trim() || defaultPrompt;
}

/**
 * Replace only the fixed persona inside a session prompt. Skills, plugin
 * contributions, shell policy, and other runtime instructions stay intact.
 */
export function replacePiAgentSystemPrompt(
  sessionPrompt: string,
  appliedPrompt: string,
  replacementPrompt: string,
): string {
  if (appliedPrompt === replacementPrompt || !appliedPrompt) return sessionPrompt;
  return sessionPrompt.includes(appliedPrompt)
    ? sessionPrompt.replace(appliedPrompt, replacementPrompt)
    : sessionPrompt;
}

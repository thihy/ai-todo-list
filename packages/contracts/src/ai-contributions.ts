export type AIPermissionTier = 'auto' | 'notify-undo' | 'block';

export interface AIAbortSignal {
  readonly aborted: boolean;
}

export interface AIToolServiceProvider {
  get(name: string): unknown;
  waterfall?(name: string, ...args: unknown[]): unknown;
}

export interface AIToolAgentContext {
  readonly id?: string;
  readonly provider?: string;
  readonly model?: string;
}

export interface AIToolExecutionContext {
  readonly signal: AIAbortSignal;
  readonly agent?: AIToolAgentContext;
  readonly services?: AIToolServiceProvider;
  /**
   * Session-scoped host approval callback. Tool packages declare a permission
   * tier; the AI host still owns the concrete approval/audit policy.
   */
  authorizeTool?(
    toolName: string,
    args: unknown,
    signal: AIAbortSignal,
  ): boolean | Promise<boolean>;
}

export interface AIToolContribution {
  readonly label?: string;
  readonly name: string;
  readonly description: string;
  readonly parameters: unknown;
  readonly permissionTier: AIPermissionTier;
  prepareArguments?(args: unknown): unknown | Promise<unknown>;
  execute(args: unknown, context: AIToolExecutionContext): unknown | Promise<unknown>;
  /**
   * Produce the model-facing content for an execution result. Native MCP tools
   * use this to preserve text and image blocks without teaching the host about
   * the provider-specific result shape.
   */
  renderModelResult?(
    value: unknown,
    context: AIToolExecutionContext,
  ): unknown | Promise<unknown>;
}

export interface AIPromptFragmentContribution {
  readonly id: string;
  readonly content: string;
  readonly order?: number;
}

export interface AISkillContribution {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly instructions?: string;
  /**
   * Absolute path to the skill entry document. Plugins use this for packaged
   * file-backed skills whose references are relative to the skill directory.
   */
  readonly filePath?: string;
  readonly source?: string;
  readonly userInvocable?: boolean;
}

export interface AIMcpServerConnection {
  readonly url: string;
  readonly token?: string;
  close(): void | Promise<void>;
}

/**
 * A protocol-level MCP contribution. Feature packages own the server and its
 * tool schemas. The AI implementation only knows how to connect to MCP.
 */
export interface AIMcpServerContribution {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  /**
   * Stable model-facing name prefix chosen by the contributing plugin. A
   * plugin may use a non-empty prefix for transcript compatibility, while an
   * empty string preserves the server's native tool names.
   */
  readonly toolPrefix?: string;
  /**
   * Upper bound for one tool call. The AI host owns the transport and uses
   * this value to keep longer local editor transactions from being cut off by
   * the default response timeout.
   */
  readonly timeoutMs?: number;
  prepareArguments?(toolName: string, args: unknown): unknown | Promise<unknown>;
  /**
   * Declare the host policy tier for an MCP tool. The AI runtime applies this
   * host-owned policy and does not need to recognize feature-specific names.
   */
  permissionTier?(toolName: string, args: unknown): AIPermissionTier;
  start(): Promise<AIMcpServerConnection>;
}

export interface AIContextTurn {
  readonly conversationId: string;
  readonly automation: boolean;
  readonly signal: AIAbortSignal;
}

/**
 * Per-session context adapter owned by a feature package. The AI host binds
 * the active turn before each model call and reads only providers that remain
 * registered for the session's capability snapshot.
 */
export interface AIContextSession {
  bind?(turn: AIContextTurn | undefined): void;
  read(turn: AIContextTurn): string | undefined | Promise<string | undefined>;
  dispose?(): void | Promise<void>;
}

export interface AIContextContribution {
  readonly id: string;
  readonly order?: number;
  /**
   * Historical transcript marker. Keep this stable because it survives
   * uninstalling the plugin that produced the context.
   */
  readonly customType: string;
  createSession(): AIContextSession;
}

export interface AIPresentationResult {
  readonly isError: boolean;
  readonly value?: unknown;
  readonly error?: string;
}

export interface AIToolPresentationProps {
  readonly callId?: string;
  readonly toolName: string;
  readonly args: unknown;
  readonly argsKnown: boolean;
  readonly result: unknown;
  readonly resultKnown?: boolean;
  readonly presentationMeta?: unknown;
  readonly ok: boolean;
  readonly state?:
    | 'running'
    | 'done'
    | 'error'
    | 'stopped'
    | 'missing-call'
    | 'missing-result';
}

export interface AIPresentationContribution {
  readonly id: string;
  readonly toolName: string;
  presentCall?(args: unknown): unknown;
  presentResult?(args: unknown, result: AIPresentationResult): unknown;
}

export interface AICapabilityPack {
  readonly tools?: readonly AIToolContribution[];
  readonly prompts?: readonly AIPromptFragmentContribution[];
  readonly skills?: readonly AISkillContribution[];
  readonly contexts?: readonly AIContextContribution[];
  readonly presentations?: readonly AIPresentationContribution[];
  readonly mcpServers?: readonly AIMcpServerContribution[];
}

export interface AIToolDescriptor {
  readonly label?: string;
  readonly name: string;
  readonly description: string;
  readonly parameters: unknown;
  readonly permissionTier: AIPermissionTier;
  prepareArguments?(args: unknown): unknown | Promise<unknown>;
}

export interface AIToolHistoryEntry {
  readonly toolName: string;
  readonly call: unknown;
  readonly result: unknown;
}

export interface AIToolExecutionSuccess {
  readonly ok: true;
  readonly toolName: string;
  readonly value: unknown;
  readonly content?: unknown;
  readonly presentationMeta?: unknown;
  readonly history: AIToolHistoryEntry;
}

export interface AIToolExecutionFailure {
  readonly ok: false;
  readonly toolName: string;
  readonly code:
    | 'ai_tool_unavailable'
    | 'ai_tool_permission_denied'
    | 'ai_tool_execution_failed';
  readonly message: string;
  readonly history?: AIToolHistoryEntry;
}

export type AIToolExecutionOutcome =
  | AIToolExecutionSuccess
  | AIToolExecutionFailure;

export interface AITurnCapabilitySnapshot {
  readonly tools: readonly AIToolDescriptor[];
  readonly prompts: readonly AIPromptFragmentContribution[];
  readonly skills: readonly AISkillContribution[];
  readonly contexts: readonly AIContextContribution[];
  readonly mcpServers: readonly AIMcpServerContribution[];
}

export interface AIToolPermissionRequest {
  readonly tool: AIToolDescriptor;
  readonly args: unknown;
  readonly signal: AIAbortSignal;
  readonly context: AIToolExecutionContext;
}

export type AIToolPermissionPolicy = (
  request: AIToolPermissionRequest,
) => boolean | Promise<boolean>;

export interface AIToolContributionService {
  registerPack(pack: AICapabilityPack): () => void | Promise<void>;
  activeTools(): readonly AIToolDescriptor[];
  activePrompts(): readonly AIPromptFragmentContribution[];
  activeSkills(): readonly AISkillContribution[];
  activeContexts(): readonly AIContextContribution[];
  activeMcpServers(): readonly AIMcpServerContribution[];
  turnSnapshot(): AITurnCapabilitySnapshot;
  snapshotPack(): AICapabilityPack;
  subscribe(listener: () => void): () => void;
  executeTool(
    toolName: string,
    args: unknown,
    context: AIToolExecutionContext,
  ): Promise<AIToolExecutionOutcome>;
}

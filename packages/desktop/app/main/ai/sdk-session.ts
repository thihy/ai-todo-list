import {
  createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager,
  type ToolDefinition, type ExtensionFactory, type Skill,
} from '@earendil-works/pi-coding-agent';
import { join } from 'node:path';
import type { ResolvedEndpoint } from './endpoints';
import { createPiModel } from './pi-model';

export interface SdkSessionOptions {
  cwd: string;
  agentDir: string;
  endpoint: ResolvedEndpoint;
  userAgent: string;
  systemPrompt: string;
  sessionManager?: SessionManager;
  // Pi's SDK accepts heterogeneous schema-specific tool definitions.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tools: ToolDefinition<any, any>[];
  extensions?: ExtensionFactory[];
  skillDirs?: string[];
  skillCatalog?: () => Skill[];
}

/** All resources and provider credentials are explicitly owned by the app. */
export async function createSdkSession(options: SdkSessionOptions) {
  const configured = createPiModel(options.endpoint, options.userAgent);
  const modelRuntime = await ModelRuntime.create({
    authPath: join(options.agentDir, 'auth.json'), modelsPath: null,
    modelsStorePath: join(options.agentDir, 'models-cache.json'), refreshOnCreate: false,
    allowModelNetwork: false,
  });
  modelRuntime.registerProvider('todo-list', {
    name: 'AI待办', baseUrl: options.endpoint.baseUrl,
    apiKey: options.endpoint.apiKey || 'local', api: configured.model.api,
    models: [configured.model], streamSimple: configured.streamFn,
  });
  const settingsManager = SettingsManager.inMemory({
    // Pi owns between-tool-turn, post-run and pre-prompt compaction. Reserve
    // 20% of the window to retain the application's 80% trigger policy.
    compaction: { enabled: true, reserveTokens: Math.ceil(configured.model.contextWindow * 0.2) },
  });
  const resourceLoader = new DefaultResourceLoader({
    cwd: options.cwd, agentDir: options.agentDir, settingsManager,
    noExtensions: true, noContextFiles: true, noThemes: true, noPromptTemplates: true,
    extensionFactories: options.extensions ?? [], additionalSkillPaths: options.skillDirs ?? [],
    skillsOverride: options.skillCatalog ? () => ({ skills: options.skillCatalog!(), diagnostics: [] }) : undefined,
    systemPrompt: options.systemPrompt,
  });
  await resourceLoader.reload();
  return createAgentSession({
    cwd: options.cwd, agentDir: options.agentDir, modelRuntime,
    model: configured.model, settingsManager, resourceLoader,
    sessionManager: options.sessionManager ?? SessionManager.create(options.cwd, join(options.agentDir, 'sessions')),
    noTools: 'builtin', customTools: options.tools,
  });
}

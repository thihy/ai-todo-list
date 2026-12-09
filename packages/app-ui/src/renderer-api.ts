import type {
  AIConversation,
  AIConversationHistoryResult,
  AIConversationListResult,
  AIModel,
  AIAskResult,
  AIExecutionSnapshot,
  AIPermissionPresetSnapshot,
  AppFocus,
  AppIconRequest,
  AppLinkInput,
  AssistantCommand,
  AutomationInput,
  AutomationSnapshot,
  DirectAppLinkInput,
  DocumentVersion,
  DocumentVersionContent,
  DocumentVersionList,
  DocumentVersionListRequest,
  DocumentVersionTarget,
  DrawingScene,
  ExtractedAppIcon,
  LinkApplication,
  LinkAppEntry,
  LinkDiscovery,
  LocalLinkKind,
  PetAnimationInput,
  PetConfigureInput,
  PetSendInput,
  PetSnapshot,
  PetWorkInput,
  PluginPackageRequest,
  PluginPackageStatus,
  ProgressLogEntry,
  RendererAppEvent,
  RendererAppEventMap,
  RendererDocumentEditorId,
  RendererDrawingMeta,
  RendererInboxAttachment,
  RendererIpcResult,
  RendererSettingsPatch,
  RendererSettingsSnapshot,
  RendererStartupComponentState,
  RendererTagCatalogEntry,
  RendererTagCatalogRow,
  SearchFilters,
  SkillItem,
  TaskFileEntry,
  TaskSearchResult,
  Todo,
  TodoCreate,
  TodoFilter,
  TodoLink,
  TodoPatch,
  TodoStats,
  UserQuestionAnswerItem,
} from '@ai-todo/contracts';

export interface RendererCompactPreferences {
  readonly enabled: boolean;
  readonly opacity: number;
  readonly alwaysOnTop: boolean;
  readonly manualSize: boolean;
  readonly bounds: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  } | null;
}

/**
 * The renderer host's compatibility API. Feature UI can use only this
 * contextBridge facade; it does not receive Node, Electron, filesystem, or
 * raw ipcRenderer access.
 */
export interface RendererTodoListApi {
  readonly pet: {
    snapshot(): Promise<RendererIpcResult<PetSnapshot>>;
    configure(input: PetConfigureInput): Promise<RendererIpcResult<void>>;
    send(input: PetSendInput): Promise<RendererIpcResult<void>>;
    work(input: PetWorkInput): Promise<RendererIpcResult<void>>;
    stop(): Promise<RendererIpcResult<void>>;
    hit(hit: boolean): Promise<RendererIpcResult<void>>;
    drag(active: boolean): Promise<RendererIpcResult<void>>;
    animation(input: PetAnimationInput): Promise<RendererIpcResult<void>>;
  };
  readonly skill: {
    list(): Promise<RendererIpcResult<SkillItem[]>>;
    install(source?: string): Promise<RendererIpcResult<SkillItem | null>>;
    installBundled(name: string): Promise<RendererIpcResult<{ name: string; path: string }>>;
    commands(conversationId?: string): Promise<RendererIpcResult<AssistantCommand[]>>;
  };
  readonly automation: {
    list(): Promise<RendererIpcResult<AutomationSnapshot>>;
    save(input: AutomationInput, id?: string): Promise<RendererIpcResult<AutomationSnapshot>>;
    remove(id: string): Promise<RendererIpcResult<AutomationSnapshot>>;
    run(id: string): Promise<RendererIpcResult<AutomationSnapshot>>;
  };
  readonly todo: {
    list(filter: TodoFilter): Promise<RendererIpcResult<Todo[]>>;
    get(id: string): Promise<RendererIpcResult<Todo | null>>;
    create(input: TodoCreate): Promise<RendererIpcResult<{ id: string; todo: Todo }>>;
    update(id: string, patch: TodoPatch): Promise<RendererIpcResult<Todo>>;
    search(
      query: string,
      limit?: number,
      filters?: SearchFilters,
    ): Promise<RendererIpcResult<TaskSearchResult>>;
    move(id: string, parentId: string | null, beforeId?: string | null): Promise<RendererIpcResult<Todo>>;
    stats(windowDays?: number): Promise<RendererIpcResult<TodoStats>>;
    delete(id: string): Promise<RendererIpcResult<unknown>>;
    restore(id: string): Promise<RendererIpcResult<unknown>>;
    pinnedWork(): Promise<RendererIpcResult<Todo[]>>;
    work(id: string, command: string): Promise<RendererIpcResult<unknown>>;
    batchUpdate(ids: string[], patch: TodoPatch): Promise<RendererIpcResult<unknown>>;
    setSelectedDoc(todoId: string, tabId: string | null): Promise<RendererIpcResult<unknown>>;
  };
  readonly progress: {
    list(todoId: string): Promise<RendererIpcResult<ProgressLogEntry[]>>;
    log(
      todoId: string,
      percent: number,
      note?: string,
    ): Promise<RendererIpcResult<{ entry: ProgressLogEntry; todo: Todo }>>;
    updateNote(entryId: string, note: string | null): Promise<RendererIpcResult<ProgressLogEntry>>;
  };
  readonly content: {
    readBody(id: string): Promise<RendererIpcResult<{ markdown: string; version: number }>>;
    writeBody(
      id: string,
      markdown: string,
      expectVersion?: number,
    ): Promise<RendererIpcResult<{ version: number }>>;
  };
  readonly document: {
    openOffice(todoId: string, fileName: string): Promise<RendererIpcResult<{ src: string; partition: string }>>;
    closeOffice(): Promise<RendererIpcResult<boolean>>;
    mindMapSuggest(request: import('@ai-todo/contracts').MindMapSuggestionRequest): Promise<RendererIpcResult<import('@ai-todo/contracts').MindMapProposal>>;
    mindMapCanvasRegister(request: import('@ai-todo/contracts').MindMapCanvasRegistration): Promise<RendererIpcResult<void>>;
    mindMapCanvasResponse(request: import('@ai-todo/contracts').MindMapCanvasResponse): Promise<RendererIpcResult<void>>;
    versionList(request: DocumentVersionListRequest): Promise<RendererIpcResult<DocumentVersionList>>;
    versionRead(
      request: DocumentVersionTarget & { version: number },
    ): Promise<RendererIpcResult<DocumentVersionContent>>;
    versionCreate(
      request: DocumentVersionTarget & { description: string; expectedContent?: string },
    ): Promise<RendererIpcResult<DocumentVersion>>;
    versionSuggestDescription(request: DocumentVersionListRequest): Promise<RendererIpcResult<string>>;
    import(
      todoId: string,
      paths?: string[],
      importOptions?: Record<string, boolean> | boolean,
    ): Promise<RendererIpcResult<{ files: TaskFileEntry[] }>>;
    pathsForFiles(files: File[]): string[];
    list(todoId: string): Promise<RendererIpcResult<{ files: TaskFileEntry[] }>>;
    refresh(todoId: string): Promise<RendererIpcResult<{ files: TaskFileEntry[] }>>;
    create(request: {
      todoId: string;
      title?: string | null;
      kind?: RendererDocumentEditorId;
    }): Promise<RendererIpcResult<TaskFileEntry>>;
    read(
      todoId: string,
      fileName: string,
    ): Promise<RendererIpcResult<{ content: string; version: number }>>;
    write(
      todoId: string,
      fileName: string,
      content: string,
      expectVersion?: number,
    ): Promise<RendererIpcResult<{ version: number; updatedAt: number }>>;
    rename(
      todoId: string,
      fileName: string,
      title: string,
    ): Promise<RendererIpcResult<{ fileName: string; label: string }>>;
    remove(todoId: string, fileName: string): Promise<RendererIpcResult<void>>;
  };
  readonly documentWindow: {
    open(request: {
      todoId: string;
      fileName: string;
      documentKind: string;
      tabId: string;
    }): Promise<RendererIpcResult<{ windowId: number }>>;
    status(request: {
      todoId: string;
      fileName: string;
    }): Promise<RendererIpcResult<{ open: boolean }>>;
    context(): Promise<RendererIpcResult<{
      todoId: string;
      fileName: string;
      documentKind: string;
      tabId: string;
      taskTitle: string;
      isGroup: boolean;
      documentTitle: string;
      conversation: import('@ai-todo/contracts').AIConversation;
    }>>;
    close(): Promise<RendererIpcResult<boolean>>;
  };
  readonly drawing: {
    canvasReady(payload: import('@ai-todo/contracts').DrawingCanvasReadyPayload): Promise<RendererIpcResult<void>>;
    canvasGone(drawingId: string): Promise<RendererIpcResult<void>>;
    applied(payload: import('@ai-todo/contracts').DrawingAppliedPayload): Promise<RendererIpcResult<void>>;
    exported(payload: import('@ai-todo/contracts').DrawingExportResult): Promise<RendererIpcResult<void>>;
    contextResult(payload: import('@ai-todo/contracts').DrawingContextResult): Promise<RendererIpcResult<void>>;
    engineResult(payload: import('@ai-todo/contracts').DrawingEngineResult): Promise<RendererIpcResult<void>>;
    list(todoId: string): Promise<RendererIpcResult<RendererDrawingMeta[]>>;
    read(id: string): Promise<RendererIpcResult<DrawingScene | null>>;
    save(
      todoId: string,
      scene: DrawingScene,
      id?: string,
      title?: string,
    ): Promise<RendererIpcResult<RendererDrawingMeta>>;
    delete(id: string): Promise<RendererIpcResult<void>>;
    rename(id: string, title: string): Promise<RendererIpcResult<RendererDrawingMeta>>;
  };
  readonly link: {
    list(todoId: string): Promise<RendererIpcResult<TodoLink[]>>;
    add(input: {
      todoId: string;
      title?: string | null;
      url: string;
      description?: string | null;
      appLink?: AppLinkInput;
      directAppLink?: DirectAppLinkInput;
      localKind?: LocalLinkKind;
    }): Promise<RendererIpcResult<TodoLink>>;
    update(
      input: { id: string; title: string; description: string } & (
        | { url: string }
        | { parameters: Record<string, string>; appLink?: AppLinkInput }
      ),
    ): Promise<RendererIpcResult<TodoLink>>;
    remove(id: string): Promise<RendererIpcResult<void>>;
    openApp(id: string): Promise<RendererIpcResult<void>>;
    openLocal(id: string, action: 'open' | 'reveal'): Promise<RendererIpcResult<void>>;
    openWeb(url: string): Promise<RendererIpcResult>;
    pickFile(kind?: LocalLinkKind): Promise<RendererIpcResult<{ url: string; title: string; localKind: LocalLinkKind } | null>>;
    fetchMeta(
      url: string,
    ): Promise<RendererIpcResult<{ title: string; description: string; resolvedUrl: string }>>;
  };
  readonly appLink: {
    list(): Promise<RendererIpcResult<LinkAppEntry[]>>;
    save(application: LinkApplication): Promise<RendererIpcResult<LinkAppEntry>>;
    remove(id: string): Promise<RendererIpcResult<void>>;
    pin(id: string, pinned: boolean): Promise<RendererIpcResult<void>>;
    discover(): Promise<RendererIpcResult<LinkDiscovery>>;
    extractIcon(
      request: AppIconRequest,
    ): Promise<RendererIpcResult<ExtractedAppIcon | null>>;
    listInstalledApplications(): Promise<RendererIpcResult<Array<{ id: string; name: string }>>>;
    import(): Promise<RendererIpcResult<LinkAppEntry[] | null>>;
    export(id: string): Promise<RendererIpcResult<boolean>>;
    test(input: {
      application: LinkApplication;
      templateId: string;
      parameters: Record<string, string>;
    }): Promise<RendererIpcResult<void>>;
  };
  readonly inbox: {
    list(args: { todoId: string }): Promise<RendererIpcResult<RendererInboxAttachment[]>>;
    attachBlob(args: {
      todoId: string;
      dataUrl: string;
      filename: string;
      mime: string;
    }): Promise<RendererIpcResult<RendererInboxAttachment>>;
    rename(args: {
      id: string;
      title: string;
    }): Promise<RendererIpcResult<RendererInboxAttachment>>;
    read(
      args: { id: string },
    ): Promise<RendererIpcResult<{ dataUrl: string; mime: string; filename: string }>>;
    remove(args: { id: string }): Promise<RendererIpcResult<null>>;
  };
  readonly settings: {
    get(): Promise<RendererIpcResult<RendererSettingsSnapshot>>;
    set(patch: RendererSettingsPatch): Promise<RendererIpcResult<RendererSettingsSnapshot>>;
    chooseDataDir(): Promise<RendererIpcResult<{ path: string }>>;
  };
  readonly tag: {
    activeCatalog(): Promise<RendererIpcResult<RendererTagCatalogRow[]>>;
    list(opts?: { activeOnly?: boolean }): Promise<RendererIpcResult<RendererTagCatalogEntry[]>>;
  };
  readonly ai: {
    models(): Promise<RendererIpcResult<{ models: AIModel[] }>>;
    health(): Promise<RendererIpcResult<{
      ok: boolean;
      mode: 'real' | 'shim';
      latencyMs?: number;
      error?: string;
    }>>;
    execution(conversationId: string): Promise<RendererIpcResult<AIExecutionSnapshot>>;
    cancel(
      conversationId: string,
      invocationId?: string,
    ): Promise<RendererIpcResult<{ ok: boolean }>>;
    steer(req: {
      conversationId: string;
      invocationId: string;
      prompt: string;
    }): Promise<RendererIpcResult<{ accepted: boolean }>>;
    ask(req: {
      retryGroupId?: string;
      prompt: string;
      conversationId: string;
      model?: AIModel;
      tools?: string[];
      invocationId?: string;
      history?: Array<{ role: 'user' | 'assistant'; content: string }>;
      intent?: 'chat' | 'create-task';
    }): Promise<RendererIpcResult<AIAskResult>>;
    suggestTags(input: {
      title: string;
      body?: string;
      existingTags?: string[];
      limit?: number;
    }): Promise<RendererIpcResult<{ tags: string[] }>>;
  };
  readonly conversation: {
    list(opts?: {
      includeArchived?: boolean;
      limit?: number;
      offset?: number;
    }): Promise<RendererIpcResult<AIConversationListResult>>;
    create(input?: { title?: string; todoId?: string }): Promise<
      RendererIpcResult<{ conversation: AIConversation }>
    >;
    rename(id: string, title: string): Promise<
      RendererIpcResult<{ conversation: AIConversation }>
    >;
    archive(id: string): Promise<RendererIpcResult<{ ok: boolean }>>;
    unarchive(id: string): Promise<RendererIpcResult<{ ok: boolean }>>;
    delete(id: string): Promise<RendererIpcResult<{ deleted: boolean }>>;
    confirmDelete(id: string, title: string): Promise<
      RendererIpcResult<{ confirmed: boolean }>
    >;
    deleteMany(ids: string[]): Promise<RendererIpcResult<{ deleted: number }>>;
    confirmDeleteMany(count: number, titles?: string[]): Promise<
      RendererIpcResult<{ confirmed: boolean }>
    >;
    history(id: string): Promise<RendererIpcResult<AIConversationHistoryResult>>;
  };
  readonly aiUserQuestion: {
    answer(
      reqId: string,
      answers: UserQuestionAnswerItem[],
    ): Promise<RendererIpcResult<{ ok: true }>>;
  };
  readonly aiUserApproval: {
    answer(
      reqId: string,
      decision: 'allow-once' | 'reject',
    ): Promise<RendererIpcResult<{ ok: true }>>;
    grantAlways(req: {
      reqId: string;
      toolName: string;
    }): Promise<RendererIpcResult<{ ok: true }>>;
    grantSession(req: {
      reqId: string;
      toolName: string;
      conversationId: string;
    }): Promise<RendererIpcResult<{ ok: true }>>;
  };
  readonly aiPermissionPreset: {
    get(req?: { conversationId?: string }): Promise<
      RendererIpcResult<AIPermissionPresetSnapshot>
    >;
    set(req: {
      conversationId: string;
      preset: string;
    }): Promise<RendererIpcResult<{ stored: string; applied: boolean }>>;
    confirm(req: { preset: string }): Promise<RendererIpcResult<{ confirmed: boolean }>>;
  };
  readonly app: {
    pluginPackages(
      request: PluginPackageRequest,
    ): Promise<RendererIpcResult<PluginPackageStatus>>;
    setFocus(focus: AppFocus | null): Promise<RendererIpcResult>;
    setTitleBarOverlay(opts: { dim: boolean }): Promise<RendererIpcResult>;
    compact(enabled: boolean, todoId?: string): Promise<RendererIpcResult<void>>;
    compactConfigure(patch: {
      enabled?: boolean;
      opacity?: number;
      alwaysOnTop?: boolean;
    }): Promise<RendererIpcResult<RendererCompactPreferences>>;
    compactMenu(): Promise<RendererIpcResult<void>>;
    compactTaskMenu(
      todoId: string,
      anchor?: { x: number; y: number },
    ): Promise<RendererIpcResult<void>>;
    compactProgress(todoId: string): Promise<RendererIpcResult<void>>;
    importBlob(input: {
      conversationId: string | null;
      name: string;
      mime: string;
      dataUrl: string;
    }): Promise<RendererIpcResult<{ path: string; name: string; mime: string; size: number }>>;
    pickFile(): Promise<RendererIpcResult<{
      canceled: boolean;
      path?: string;
      name?: string;
      mime?: string;
      size?: number;
    }>>;
    screenshot(args: { conversationId: string | null }): Promise<RendererIpcResult<{
      canceled: boolean;
      path?: string;
      name?: string;
      mime?: string;
      size?: number;
    }>>;
    relinkDraft(args: {
      conversationId: string;
      paths: string[];
    }): Promise<RendererIpcResult<void>>;
    openTaskDir(todoId: string): Promise<RendererIpcResult<{ path: string }>>;
    startupGet(): Promise<RendererIpcResult<{ ai: RendererStartupComponentState }>>;
    startupRetry(
      component: 'ai',
    ): Promise<RendererIpcResult<{
      accepted: boolean;
      reason?: 'not_failed' | 'already_in_flight';
    }>>;
  };
  on<E extends RendererAppEvent>(
    event: E,
    listener: (payload: RendererAppEventMap[E]) => void,
  ): () => void;
}

# ADR-009: The Pi SDK enters the application through a stable integration layer

- **Status:** Accepted
- **Date:** 2026-11 (2.0.0)
- **Supersedes:** [ADR-003](003-dsh-integration-layer.md) — DSH 被 Pi coding-agent SDK
  取代，但「集成层」这个决定本身仍然成立，只是换了实现。

## Context

ADR-003 决定：主进程不直接面对 agent 运行时的内部 API，而是走一层稳定边界。
DSH（`@deepseek-ai/dsh-*`）已被 Pi coding-agent SDK（`@earendil-works/pi-coding-agent` /
`pi-ai` / `pi-agent-core`）取代，那条边界要写给现在这套实现。

压力和当年类似：

1. SDK 自己的会话模型、工具协议、事件流跟本应用的任务/文档模型完全不同；
   主进程如果到处直接用 SDK 类型，换 SDK 就要重写一大片。
2. 领域工具（`todo.*` / `content.*` / `inbox.*` / `drawing.*`）是本应用的产品
   概念，不该被 SDK 的工具 schema 反过来定义。

## Decision

- AI 运行时是 Pi coding-agent SDK，代码全部在 `src/main/ai/`。
- 集成层分两层：
  - **契约层** `src/main/ai/runtime.ts`：`AIRuntime` 接口、`AIRuntimeDeps`、`warmupAIRuntime()` /
    `resetAIRuntimeForRetry()`、`foldHistory()`、会话级工具授权。调用方（IPC、桌宠、
    自动化）只认这个接口，不认 SDK 类型。
  - **实现层** `src/main/ai/sdk-runtime.ts`：`createSdkRuntime()` 构造 Pi 的 `AgentSession`，
    装配工具、技能目录、后台任务、权限门与压缩。
- 领域工具在 `src/main/ai/domain-tools.ts` 里按应用语义实现（直接读写任务目录与
  `todo.json`），再经 `src/main/ai/sdk-domain-tools.ts` 适配成 SDK 的 `ToolDefinition`。
  这样领域工具不依赖 SDK 类型，可以单独测。
- 会话文件由应用托管：一条对话 = `<workspace>/conversations/<base64url(id)>/`，里面是
  `conversation.json`（列表元数据）与 `sessions/*.jsonl`（记录）。SDK 自己的 agent 目录
  （内部状态）放在 `<workspace>/.agent`。
- 系统提示词是应用自己的（`resources/ai/system-prompt.md`），不从 SDK 来。

## Impact

- 换 SDK 只动实现层，契约层与所有调用方不动。
- 领域工具不依赖 SDK 类型，能单测；SDK 只在 `sdk-runtime.ts` 一处出现。
- 启动路径不依赖 SDK 的容器/插件装配，冷启动成本只剩一次 SDK 会话构造。

## Boundaries

- 权限三级（auto / notify+undo / block）、离线网络策略、工具审批与自动复核都由应用决定，
  不由 SDK 决定。
- 1.x 的 DSH 目录（`dsh-sessions` / `dsh_attachments` / `dsh_workspace`）与相关兼容
  代码已随 2.0 删除，见 [ADR-008](008-files-are-the-only-source-of-truth.md)。

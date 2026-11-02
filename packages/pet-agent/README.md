# pet-agent

独立的桌宠主 Agent 协调包。借鉴 MIT 许可的 dsh-superagent-prototype 的工作/派工分离思想；当前实现未复制原型源码。小猫和小狗由宿主渲染，共用同一逻辑 Agent。

## API

`PetAgent` 注入 `repository`、`executor`、`conversation` 和 `policy`。调用 `start()` 后使用 `receive(message)` 对话，`accept()` 承接明确工作，`followUp()`/`retry()`/`cancel()` 管理已有工作，`list()`/`get()` 查询，`subscribe()` 接收界面事件，`close()` 关闭。`flushConversation()` 只等待主对话，不等待长任务。宿主必须保证单个 Repository 只有一个活动协调器。

工作状态：queued → working → waiting / attention / ready / blocked / failed。后续输入可继续原工作；失败重试创建新 attempt。cancelled 不可自动恢复。授权由宿主策略检查，执行工具也必须使用同样或更窄的权限。执行记录不会自动创建用户 Todo。

主 Agent 不在模型回合中轮询 worker。工作执行期间主会话可继续聊天。未关联消息先进入主会话；模型使用真实 workId 明确路由，歧义时询问用户。普通进展仅保留在工作记录，结果、问题和可操作失败进入主对话。宿主用 work.changed 显示工作状态，用主会话流显示对话及气泡。

## Storage

`pet-agent/storage` 提供 `MemoryRepository` 和 `SqliteRepository`。后者接收同步 `exec`/`prepare().get/run` 连接（better-sqlite3 或 node:sqlite），数据库连接由宿主持有和关闭。只写 pet_agent_state 表，使用 BEGIN IMMEDIATE/COMMIT/ROLLBACK 原子提交；不访问其他应用数据库。schema 版本不匹配时拒绝启动。工作、待送输入和 outbox 同时提交。

投递是至少一次：ConversationRuntime.notify 必须按 notice.id 去重，Executor 必须按 input.id 去重。未确认输入在恢复时重放，故非幂等业务操作需宿主自己核对执行结果。关闭应用不意味着进程继续运行；重启将中断 attempt 转回队列，保留历史。取消/被替换 attempt 的晚到结果仅记录历史，不发布为成功。执行器必须响应 AbortSignal 并使 run 最终结束。

## Pi

`pet-agent/pi` 的 createPiAdapters 接收宿主会话工厂，使用 Pi 0.85.1 AgentSession 的 prompt/abort/dispose 公共 API。宿主配置模型、持久化 SessionManager、主/worker 提示词和工具；createMainTools/createWorkerTools 提供协调工具。主会话与 worker 会话独立。核心入口不加载 Pi。工具权限由宿主在执行边界校验；只有模型声明工具名不构成授权。

## Development

在本目录运行 `pnpm build`、`pnpm typecheck`、`pnpm test`。打包后可通过本地 tarball 在独立宿主安装；不需要 Electron、React 或原项目源码。

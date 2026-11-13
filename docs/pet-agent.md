# 桌宠与 pet-agent

AI待办侧栏底部的爪印按钮打开桌宠。点击宠物打开/收起对话，按住拖动移动窗口，右键宠物也可打开。对话顶部可切换小猫/小狗，同一会话及后台工作继续保留。Esc 收起，Enter 发送，Shift+Enter 换行；输入法组词期间 Enter 不发送。系统减少动态效果或“暂停动画”使用静态画面。

## 对话与工作

使用 AI待办已有模型配置。短请求直接回答，明确交办的长工作由主 Agent 调用 pet_work_accept，独立执行会话处理。工作期间可以继续聊天。工作页可追加要求、查看结果、重试失败或停止工作；对话中的“停止回复”只停止主回复。隐藏桌宠仅隐藏窗口，工作继续，侧栏可再次打开。

追加要求应指向明确工作；歧义由主 Agent 询问，不能凭空生成工作 ID。内部工作不会自动创建 Todo。需要写文件、命令执行等额外工具时，承接工具必须列明相应工具名；执行仍经过现有应用的权限预设和审批。普通聊天创建 Todo 继续遵守确认规则。

`packages/pet-agent` 是独立包。应用通过公开导出依赖它，开发时为 link 依赖；predev/prebuild 先构建该包。核心管理工作、attempt、输入及报告，Pi 可选适配接入模型会话。Electron 宿主连接应用原有 SDK、工具权限、聊天流和透明窗口。常规进展保留在工作页，结果、问题和需要处理的失败投递到聊天。结果也写入主模型上下文，无需额外模型调用重复结果。

## 数据与恢复

- `{dataDir}/pet-agent/host.json` 保存宿主状态（面板开关、角色、窗口位置和聊天展示记录）。
- `{dataDir}/pet-agent/state.json` 保存桌宠协调状态（works / messages / outbox），写入走「临时文件 + rename」保证原子性。
- Pi JSONL 会话沿用现有应用会话存储；执行工作关联真实对话记录（`ConversationStore`，`{dataDir}/ai-workspace/conversations/<id>/`）。
- 用户 Todo 和文档仍归现有 TaskMetaStore / TaskDirectoryStore 管理，桌宠不另建一份。

重启时保留对话与工作，将中断执行转回队列。未确认输入可能重放，业务工具须核对真实状态，不能保证外部副作用恰好一次。旧 attempt 或取消后的结果不能重新推进工作。执行器会话可能读取之前的历史，所以“恢复”不等于被关闭的系统进程继续运行。

## 素材来源

小猫、小狗媒体及动作图来自本机 thihy_ai_pet，复用了 GraphCompanion 的透明画布、命中检测、动作路由和拖动交互。见 `src/renderer/assets/pet-provenance.json` 的逐文件 SHA-256。正式采用小猫 33 段、小狗 9 段资源；小狗未校准的散步未启用。小怪兽仍是候选素材，未加入本次角色。没有生成或修改新的角色画面。

## 验证

在仓库根目录运行：

```powershell
pnpm --dir packages/pet-agent typecheck
pnpm --dir packages/pet-agent test
pnpm --dir packages/pet-agent build
node packages/pet-agent/examples/lifecycle.mjs
pnpm typecheck
pnpm build
pnpm exec playwright test tests/e2e/pet-dialogue.spec.ts
```

生命周期示例使用真实的文件存储演示并行聊天、提问、关闭重开、追加要求、失败重试与交付。Electron 测试使用本地 OpenAI 流式测试服务驱动真实 Pi SDK 工具调用，验证后台任务、连续聊天、素材绘制、角色切换及对话恢复；不使用用户凭据或远程付费模型。实际运行截图在 artifacts/pet-dialogue-dog.png。

回退时关闭桌宠入口并移除宿主依赖，不迁移或删除用户 Todo。host.json / state.json 与会话文件可保留，供后续恢复；本次未发布 npm 包。

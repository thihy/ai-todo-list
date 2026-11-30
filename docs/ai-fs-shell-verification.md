# AI 工具（fs / shell）跨平台验证清单

> win32/macOS/Linux 各跑一遍 read/write/pwsh 的读取范围、写入边界与审批。
> 自动化不能替代手动 e2e —— 沙箱走的是 OS 内核特性（Windows restricted-token + ACL），
> 只有真机才能确认 fall-closed。下面把步骤排成可勾选清单 + 关键观察点。

## 环境前置

```text
- 启动:  pnpm dev  （electron-vite dev，AI 运行时在后台 warm-up）
- workspace 落点：<dataDir>/ai-workspace/   (Windows: %APPDATA%/AI待办/ai-workspace)
                macOS: ~/Library/Application Support/AI待办/ai-workspace
                Linux: ~/.config/AI待办/ai-workspace
        路径由 src/main/ai/workspace.ts 的 resolveAIWorkspace() 解析，
        用户在设置里显式配置的工作区优先。
- 工具来源（src/main/ai/sdk-tools.ts，Pi 原生实现）：
    read / write / edit / find / grep / ls
    pwsh —— 仅在 win32 注册；其他平台不注册任何 shell 工具
- 沙箱：src/main/ai/windows-shell.ts 用 @microsoft/mxc-sdk/v1 实现
    Pi 的 PowerShellOperations；src/main/ai/configured-sandbox.ts 按设置
    选择「沙箱执行」或「直接执行」
- 网络策略：沙箱执行下网络被拒绝（仅本机回环）
```

## 步骤

- [ ] **1. workspace 创建** — 启动后检查 `<dataDir>/ai-workspace/` 存在，且 `conversations/` 子目录可见。
- [ ] **2. read auto（workspace 内）** — AI 提示："请读 ai-workspace/README.md" → 直接返回，无弹窗。
- [ ] **3. read 越界（workspace 外）** — AI 提示："用 read 读工作区外的文件" → 直接返回文件内容，不弹审批卡。
- [ ] **4. write 触发审批** — AI 提示："用 write 创建 ai-workspace/test.txt 内容 hello" → 授权弹窗弹出，预览含 file_path + content 长度 + 前 200 字符。
- [ ] **5. edit 触发审批** — AI 提示："用 edit 把 test.txt 的 hello 改成 world" → 弹窗。
- [ ] **6. shell 触发审批** —
  - Windows: "用 pwsh 跑 Get-Location" → 弹窗 + preview 显示命令
  - macOS/Linux: 没有注册 shell 工具 → 提示未知工具，不应静默改用别的后端
- [ ] **7. shell 读取全局、写入受限** — 弹窗允许后执行：
  - Windows 读取：`Get-Content C:\Windows\System32\drivers\etc\hosts` → 成功返回内容
  - Windows 写入：`Set-Content <工作区外且未授权的路径> ...` → ACL 拒绝（以实际输出为准）
- [ ] **8. 授权只对本次生效** — write 弹窗 → 点"本次允许" → 再次 write 仍弹窗。授权不落盘、不按工具名持久化；`ai.userApproval.grantAlways` / `grantSession` 两个 IPC 端点返回 `tool_grants_disabled`。
- [ ] **9. 拒绝后不重试试探** — 弹窗点"不允许" → 工具调用失败，模型收到 `APPROVAL_REJECTED`，同一轮内不再用更小载荷或别的工具继续试探。
- [ ] **10. grep / glob 直通** — AI 提示："用 grep 搜 ai-workspace 里所有含 TODO 的文件" → 直通返回搜索结果列表，无审批。

## 平台差异

| 平台 | shell 工具 | 沙箱 | 备注 |
|------|------------|------|------|
| win32 | `pwsh` | MXC 沙箱（restricted-token + ACL） | 所有本地磁盘可读，写入仅限工作区和配置目录；不支持的宿主返回明确错误，没有自动放开回退 |
| macOS | 无 | — | 当前不注册 shell 工具：没有隔离网络的本地后端 |
| linux | 无 | — | 同 macOS |

> 直接执行（`direct`）具有 Windows 当前用户的文件系统和网络权限，只适用于完全访问预设，且不适用于只读会话。

## 视觉验证（不依赖平台）

- [ ] 授权弹窗两档按钮（本次允许 / 不允许）布局美观，并显示"授权仅对本次操作有效"
- [ ] read → 读取卡片（不是 JSON 退化）
- [ ] write / edit → 差异卡片（含 file_path + newText 高亮）
- [ ] pwsh → 终端卡片（output + exitCode + signal）
- [ ] grep → 搜索结果卡片（按 file 分组）

## 单元测试覆盖

```
tests/unit/path-guard.spec.ts        — workspace 写入路径越界 + symlink 越界 + Windows 大小写 + ENOENT 回落
tests/unit/ai-grants.spec.ts         — session grant Map 隔离 + 撤销 + 清空
tests/unit/tool-presentation.spec.ts — read / write / shell / grep / glob 投影
tests/unit/windows-shell.spec.ts     — 真实 Electron 运行时下的 MXC 沙箱（全局读取、越界写入拒绝、
                                        workspace 写入、Unicode、退出码、超时、取消、
                                        回环网络拒绝、子进程清理、临时目录清理）
tests/unit/tool-grants-disabled.spec.ts — 按工具名授权的 IPC 端点被拒绝
```

## 已知未覆盖（需要手动 e2e）

- 沙箱内核级 fall-closed —— 必须真机跑 step 7 的越界命令
- ACL 权限报告的具体输出文本（以实际输出为准，不依赖字面值）
- 进程重启后审批行为不保留（授权本来就只对本次操作有效）

## 已知遗留

- `tests/unit/windows-shell.spec.ts` 在不支持的宿主上会标记为 skipped，
  而不是声称已验证隔离。

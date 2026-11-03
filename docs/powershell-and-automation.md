# PowerShell 执行与自动化排障

在“设置 → AI 文件与技能 → PowerShell 执行方式”选择后，点击“保存访问设置”。下一条命令使用新方式，正在执行的命令不会被中断。

## 执行方式

- **沙箱执行（默认）**：使用 MXC ProcessContainer，保留工作区文件读写白名单和命令禁网。宿主不支持时明确报错，不自动转为直接执行。
- **直接执行**：使用当前 Windows 用户的文件系统与网络权限，不依赖 MXC。应用自身的 AI、MCP、Chromium/Node 网络限制及禁用自动更新仍然生效。现有工具审核继续生效；只读会话禁止直接执行 PowerShell。

优先检测 PATH 中的 PowerShell 7，缺失时使用系统目录内置的 Windows PowerShell。命令使用编码传输，支持中文路径、输出、退出码、超时和进程树停止。后台命令仍由现有 job_list / job_output / job_kill 管理。

## enumeratePaths 报错

`processContainer.filesystem.enumeratePaths is not supported by this version of Windows` 表示该 Windows 不支持“只枚举目录、不读取内容”的可选文件系统能力，不等于系统完全不支持 ProcessContainer。

原先应用无条件传入盘符根目录的 enumeratePaths。现在先读取 MXC 原生探测的 baseContainerSupportsEnumeratePaths，仅在支持时附带该字段。省略字段后仍会探测完整请求，并保留原有 base-container 隔离级别、文件白名单和网络双向 deny；不会改成给整个盘符只读权限，也不会切换到无沙箱执行。如果完整请求仍不满足隔离要求，错误会明确提示选择直接执行或使用兼容宿主。

## 手动运行自动化

点击“立即执行”先返回真实运行编号和执行中状态，模型工作在后台继续。创建对话或写入用户消息不代表任务完成；清单中的“最近执行”和运行记录会显示真实结果或错误。

保存的指令会作为本轮执行工作交给 Pi，不会再次创建同一个计划。权限使用该自动化保存的预设。需要额外授权或必要信息时明确失败，不等待后台无人能回答的交互，也不会推定用户已允许。未恢复的工具错误会使运行失败；同类工具修正后成功重试可正常完成。

需要 PowerShell 自动执行的任务，应明确命令、工作目录内的输入与输出，并配置适当的执行权限。“执行方式”与“执行权限”是两个独立设置；选择直接执行本身不授予工具完全访问权限。

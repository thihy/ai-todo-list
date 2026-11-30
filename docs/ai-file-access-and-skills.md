# AI 文件访问与 Agent Skills

在「设置 → AI 文件与技能」配置技能目录；在「设置 → 安全」配置命令沙箱的可读写目录。

原生 `read`、`read_image`、`grep`、`glob`、`find` 和 `ls` 可以读取当前 Windows 用户有权访问的任意本地路径，不受 AI 工作区限制，也不会为工作区外路径弹出额外读取审批。

写入仍按会话权限与工作区边界管理。PowerShell 沙箱同样允许读取当前用户可访问的所有文件，只对工作区和用户在「设置 → 安全」中添加的“沙箱可读写目录”授予写权限。完全访问会话允许外部写入和命令，但仍保留应用自身数据目录与配置的保护规则。PowerShell 可选择“沙箱执行”或“直接执行”：沙箱通过 MXC 限制写入并禁止命令联网；直接执行具有 Windows 当前用户的文件系统和网络权限，且不适用于只读会话。工具审核仍然生效，执行方式修改在下一条命令生效。详见 [PowerShell 执行与自动化排障](powershell-and-automation.md)。

可读写目录必须是绝对路径或 `~/` 开头的用户目录。目录联接与符号链接按真实路径判断，写入目标不能借链接逃逸到未授权目录。目录修改在下一条命令生效。

用户级共享技能目录是 `~/.agents/skills`，Windows 中通常为 `%USERPROFILE%\.agents\skills`。同时加载 `~/.codex/skills`（或 `CODEX_HOME/skills`）、`~/.claude/skills` 和 `~/.pi/agent/skills`（或 `PI_CODING_AGENT_DIR/skills`）。项目级是工作区所属项目的 `.agents/skills`。额外目录每行填写一个包含技能子目录的路径，重启应用后发现。

AI 助手标题栏的技能图标提供搜索清单和安装入口；安装时选择包含有效 `SKILL.md` 的本地技能目录，验证后安装到共享目录。对话中询问“有哪些技能”时使用 `skill_list` 读取真实清单；`skill` 只加载清单中的真实技能名称，不能把 `skills` 当作技能名称。

每个技能子目录包含 `SKILL.md`，其 YAML frontmatter 必须有 `name` 和 `description`。先发现技能元数据，使用时再加载正文；`references/`、`scripts/`、`assets/` 可按需读取。读取技能目录不会自动授权脚本执行或写入。链接到其他位置的资源可以读取，但写入仍受当前会话和沙箱写入目录限制。

依据：[Agent Skills 格式规范](https://agentskills.io/specification)与[官方接入目录约定](https://agentskills.io/client-implementation/adding-skills-support)。格式规范定义 SKILL.md 内容，项目级和用户级目录是客户端之间的共享约定。

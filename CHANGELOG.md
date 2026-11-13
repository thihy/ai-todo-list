# Changelog

All notable changes to todo-list are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.0.1] - 2026-11-13

### Changed

- **数据目录只剩三类东西**：`todos/`（任务数据）、`ai-workspace/`（对话、图片、
  输入框附件、agent 内部状态）、以及少量状态文件（`pet-agent/`、
  `ai-automations.json`）。用户配置照旧在 `userData/config.json`。
  详见 [docs/releases/2.0.1.md](docs/releases/2.0.1.md)。
- 附件统一住进任务目录：UI 上传、AI 工具、剪贴板粘贴都落在
  `{任务目录}/attachments/`，记录写进该任务的 `todo.json`。数据根不再有
  `inbox-attachments/`。
- 绘图不再有独立目录 —— 绘图文件本来就住在任务目录里，数据根的 `drawings/` 已去掉。
- Pi SDK 的 agent 内部状态移到 `ai-workspace/.agent/`；沙箱 shell 临时目录移到系统
  临时目录。数据根不再有 `pi-sdk/`。
- 备份只剩三段（`todos` / `aiWorkspace` / `config`），清单里对应的
  `drawings` / `attachments` 段删除。诊断包不再统计已不存在的根级目录。

### Removed

- 旧 DSH 运行时的描述：文档、注释、CI 配置与 lint 钉版本规则全部改为 Pi SDK 现状。
- `progress.html` → `progress.md` 的一次性改名（2.0 没有从 1.x 升级的通道）。
- 渲染层遗留的 `cordis_` 死样式。

## [2.0.0] - 2026-11-13

### Changed

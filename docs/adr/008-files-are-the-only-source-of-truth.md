# ADR-008: Files are the only source of truth; there is no database and no migration path

- **Status:** Accepted
- **Date:** 2026-11 (2.0.0)

## Context

1.x 在往文件存储搬家的过程中，一直背着一条「兼容 1.x」的尾巴：

- 运行时带着 `better-sqlite3` 原生模块，只为在检测到旧 `db.sqlite` 时能把它读出来迁移；
- 迁移链（v21 → v38）留在 `src/main/db/schema.ts`，几十条 DDL；
- 还有一串「回退源」：旧对话记录目录、旧 `pi-sessions`、旧 `dsh_attachments`、旧
  `pet.sqlite`、旧 v1 磁盘布局。

代价是实打实的：

- 安装包被一个绝大多数用户用不上的原生模块撑大；
- 启动路径上留着几十行「万一有旧库就迁移」的分支，每一条都是要长期维护的兼容债；
- 数据布局每变一次就要写一条迁移，写错了就是用户数据事故。

## Decision

- **2.0 起没有数据库。** 所有状态只以文件形式存在：任务目录 + `todo.json`、对话目录 +
  `conversation.json` + `sessions/*.jsonl`、桌宠 `host.json` / `state.json`、
  用户配置 `config.json`。
- **2.0 起没有迁移代码。** `src/main/db/` 整目录删除；所有 `*-legacy.ts` /
  `*-migration.ts` 删除；所有「读旧目录再回退」的兼容分支删除。
- **2.0 不兼容 1.x。** 不提供从 1.x 升级的数据通道。1.x 的 `db.sqlite` 不会被读取，
  也不会被删除 —— 启动时只打一条警告，告诉用户旧数据需要回 1.x 导出。
- 数据布局版本由 `DATA_LAYOUT_VERSION`（`src/shared/constants.ts`）标记，只出现在
  备份清单与诊断包里，用于记录「这份数据出自哪一版布局」并做前向不兼容保护。

## Impact

- 断代是显式的：1.x 用户升级 2.0 前必须自己处理数据。发布说明与 README 写明这一点。
- 新的破坏性变更不再需要写迁移 —— 只需要决定「旧布局的文件怎么办」，而这个决定
  可以是「不支持」。
- 备份 / 恢复回归成「拷目录」。

## Boundaries

- 文档版本历史不受影响：它靠 `todos/` 仓库的 Git 历史，不靠数据库。
- 文档自身的版本记录仍留在文件里（Markdown 尾部注释块 / Excalidraw 的 `versions` 字段）。

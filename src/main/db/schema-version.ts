// 当前数据库 schema 版本。
//
// 独立成模块，让备份 / 诊断层不必加载 better-sqlite3 —— 1.1.0 起新装
// 根本不建库，这些路径应该能在没有原生模块的情况下工作。

/** 迁移链的头部版本。 */
export const SCHEMA_VERSION = 38;

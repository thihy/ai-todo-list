// ULID 生成器：任务 ID、应用链接 ID、模板 ID 都用它。
//
// 独立成模块，避免 settings / files 层反向依赖 `db/schema.ts` —— 那会把
// better-sqlite3 原生模块拖进纯配置路径。

import ulidPkg from 'ulid';
const { ulid } = ulidPkg;

/** 生成一个新的 ULID（时间有序、URL 安全）。 */
export const newId = ulid;

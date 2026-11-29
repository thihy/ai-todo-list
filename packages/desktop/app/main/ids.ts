// ULID 生成器：任务 ID、应用链接 ID、模板 ID 都用它。
//
// 独立成模块，避免 settings / files 层反向依赖存储层 —— 2.0 起存储层
// 只有文件，本来就没有原生模块可拖，但这条边界值得留着。

import ulidPkg from 'ulid';
const { ulid } = ulidPkg;

/** 生成一个新的 ULID（时间有序、URL 安全）。 */
export const newId = ulid;

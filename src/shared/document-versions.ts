/** 文档版本记录 —— 直接写在原文档里，不再有独立的 JSON 信封。
 *
 *  一条记录只有三样东西：文档内自动累加的版本号、创建时间、用户写的描述。
 *  历史正文由 Git 提交承载（见 main/git-history.ts），版本记录本身不存正文副本。
 */
export interface DocumentVersion {
  /** 文档内自动累加的版本号：1、2、3…… */
  version: number;
  /** 创建时间，毫秒时间戳。 */
  createdAt: number;
  /** 用户写的版本描述。 */
  description: string;
}

/** 一条版本记录 + 它在 Git 历史里对应的正文。 */
export interface DocumentVersionContent extends DocumentVersion {
  /** 该版本时刻的正文；Git 不可用或没有对应提交时为空。 */
  content: string;
  /** 正文是否取到了。false 表示只能看元数据。 */
  available: boolean;
}

/**
 * 工作副本在版本号里的占位。真实版本从 1 开始，0 留给「当前工作副本」——
 * 这样工作副本能跟版本走同一套预览 / 对比通道，不用另开一条数据路径。
 */
export const WORKING_COPY_VERSION = 0;

/**
 * 当前工作副本：磁盘上的正文还没记成版本。
 *
 * 只有相对最新版本**确实改过**时才存在 —— 没改过就没有工作副本可言，
 * 面板里也就不会出现一条跟最新版本重复的条目。
 */
export interface DocumentVersionWorkingCopy {
  /** 恒为 {@link WORKING_COPY_VERSION}。 */
  version: number;
  /** 文档文件最后修改时间，毫秒时间戳。 */
  createdAt: number;
  /** 固定文案「当前工作副本」。 */
  description: string;
}

/** 版本面板的完整清单：版本记录（新→旧）+ 可选的工作副本。 */
export interface DocumentVersionList {
  /** 版本记录，按新→旧排序（和 Git 历史一致）。 */
  versions: DocumentVersion[];
  /** 当前工作副本；没有改动时是 null。 */
  workingCopy: DocumentVersionWorkingCopy | null;
}

export interface DocumentVersionTarget {
  todoId: string;
  fileName: string;
}

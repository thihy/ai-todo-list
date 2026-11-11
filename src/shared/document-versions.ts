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

export interface DocumentVersionTarget {
  todoId: string;
  fileName: string;
}

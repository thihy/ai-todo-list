// App-wide constants. Mirrored in openspec spec files.

export const APP_NAME = 'todo-list';
// 必须与 package.json 的 "version" 保持一致：electron-builder 用
// package.json 的版本决定安装包文件名（ai-todo-list-Setup-${version}.exe），
// 而这里决定运行时上报的版本和"检查更新"看到的版本。两者不同步会让
// 安装包文件名和应用内显示的版本对不上。
export const APP_VERSION = '2.0.5';
export const APP_USER_AGENT = `${APP_NAME}/${APP_VERSION}`;

// User-facing brand shown in the Windows taskbar right-click menu and the
// macOS app menu (Electron calls `SetCurrentProcessExplicitAppUserModelID`
// with this on Windows when an explicit AUMID hasn't been set yet, so it
// becomes the taskbar display label). Distinct from APP_NAME: APP_NAME is
// the internal id (kept for the HTTP User-Agent and anything that
// needs an ASCII slug); this is what end users see. Must match
// `productName` in package.json so packaged builds stay consistent.
export const APP_PRODUCT_NAME = 'AI待办';

// Stable reverse-DNS Windows AppUserModelId. MUST match `appId` in
// package.json's `build` block — electron-builder uses that when
// packaging, and Windows treats different AUMIDs as different apps
// (separate taskbar entries, separate pinned state, no carry-over
// between dev and packaged installs). Sharing one id across dev +
// packaged keeps the pin/taskbar group stable when a user upgrades
// from `pnpm dev` to a packaged install.
export const APP_USER_MODEL_ID = 'com.todolist.app';

export const DEFAULT_CAPTURE_HOTKEY = 'CommandOrControl+Shift+T';
export const DEFAULT_THEME = 'system' as const;
export const DEFAULT_PROVIDER = 'deepseek' as const;

export const DEFAULT_AI_USER_AGENT = 'TodoList';

export const ROOT_DIR_NAME = '.todo-list';
// dev 模式（`!app.isPackaged`）默认 data dir 名称，与生产路径并列但加 -dev
// 后缀，避免 `pnpm dev` 写入 `%APPDATA%/.todo-list/` 污染 `pnpm dist` 安装。
export const ROOT_DIR_NAME_DEV = '.todo-list-dev';
export const CONFIG_FILENAME = 'config.json';
export const CONFIG_SUBDIR = 'config';
/**
 * 数据布局版本。2.0 起数据只以文件形式存在 —— 没有数据库，也没有迁移。
 * 这个常量只用于备份清单 / 诊断包标记「这份数据出自哪一版布局」。
 */
export const DATA_LAYOUT_VERSION = 2;
export const TODOS_SUBDIR = 'todos';
export const THUMBS_SUBDIR = 'thumbs';
export const TRASH_SUBDIR = 'trash';

export const AI_WORKSPACE_SUBDIR = 'ai-workspace';

export const COMPOSER_INBOX_SUBDIR = 'inbox';

export const MAX_BODY_VERSIONS = 20;
export const THUMB_WIDTH = 320;
export const THUMB_HEIGHT = 200;

export const PERMISSION_DEFAULT_TIMEOUT_MS = 30_000;
export const PERMISSION_DEADLINE_MS = PERMISSION_DEFAULT_TIMEOUT_MS;

// 进展时间线的「连续写合并」窗口（毫秒）。用户在 5 分钟内连续拖动进度条
// 时，所有写入折叠成一条，避免动态里堆出一串「进度 X% → Y%」。
export { PROGRESS_MERGE_WINDOW_MS } from '@ai-todo/contracts';

export const SEARCH_LIMIT_DEFAULT = 50;
export const SEARCH_LIMIT_MAX = 200;

export const SKILL_CAPTURE = 'capture';
export const SKILL_DRAFT_PROGRESS = 'draftProgress';
export const SKILL_SUMMARIZE = 'summarize';
export const SKILL_DATA_ANALYSIS = 'dataAnalysis';

// AI tool permission tiers live in ./permission-tiers.ts (underscored tool names
// matching the registry in src/main/ai/runtime.ts). The snake_case
// names that used to live here drifted from the registry; they were never
// imported by any production code.

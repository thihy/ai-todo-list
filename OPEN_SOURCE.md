# 开源软件清单 / Open-source software inventory

清单涵盖应用的直接运行时依赖、可选平台包，以及随应用构建交付的 Electron 和 Simple Mind Map。版本来自 pnpm 锁文件，许可证表达式来自对应版本的包元数据。

This inventory covers direct runtime dependencies, optional platform packages, and Electron and Simple Mind Map shipped with the application. Versions follow the pnpm lockfile and license expressions follow the resolved package metadata.

| 软件包 / Package | 版本 / Version | 许可证 / License |
| --- | --- | --- |
| `@bitclub.ai/opendesk-office`（基于 GenOffice / based on GenOffice） | `0.3.9` | `Apache-2.0` |
| `@earendil-works/pi-agent-core` | `0.85.1` | `MIT` |
| `@earendil-works/pi-ai` | `0.85.1` | `MIT` |
| `@earendil-works/pi-coding-agent` | `0.85.1` | `MIT` |
| `@excalidraw/excalidraw` | `0.18.1` | `MIT` |
| `@img/sharp-win32-x64` | `0.35.4` | `Apache-2.0 AND LGPL-3.0-or-later` |
| `@koromix/koffi-win32-x64` | `3.2.1` | `MIT` |
| `@microsoft/mxc-sdk` | `1.0.1` | `MIT` |
| `@modelcontextprotocol/sdk` | `1.32.2` | `MIT` |
| `@shikijs/langs` | `4.4.3` | `MIT` |
| `@vscode/ripgrep-win32-x64` | `1.18.0` | `MIT` |
| `@xmldom/xmldom` | `0.8.15` | `MIT` |
| `anser` | `2.3.5` | `MIT` |
| `clsx` | `2.1.1` | `MIT` |
| `cron-parser` | `5.4.0` | `MIT` |
| `diff` | `8.0.4` | `BSD-3-Clause` |
| `dompurify` | `3.4.15` | `(MPL-2.0 OR Apache-2.0)` |
| `electron` | `44.10.1` | `MIT` |
| `elkjs` | `0.12.1` | `EPL-2.0 OR GPL-3.0-or-later` |
| `gray-matter` | `4.0.3` | `MIT` |
| `jszip` | `3.10.2` | `(MIT OR GPL-3.0-or-later)` |
| `katex` | `0.16.47` | `MIT` |
| `koffi` | `3.2.1` | `MIT` |
| `marked` | `16.4.2` | `MIT` |
| `mdast-util-from-markdown` | `2.0.3` | `MIT` |
| `mdast-util-gfm` | `3.1.0` | `MIT` |
| `mdast-util-math` | `3.0.0` | `MIT` |
| `mermaid` | `11.17.2` | `MIT` |
| `micromark-core-commonmark` | `2.0.3` | `MIT` |
| `micromark-extension-gfm` | `3.0.0` | `MIT` |
| `micromark-extension-math` | `3.1.0` | `MIT` |
| `micromark-factory-space` | `2.0.1` | `MIT` |
| `micromark-util-character` | `2.1.1` | `MIT` |
| `micromark-util-classify-character` | `2.0.1` | `MIT` |
| `micromark-util-sanitize-uri` | `2.0.1` | `MIT` |
| `micromark-util-symbol` | `2.0.1` | `MIT` |
| `nanoid` | `5.1.16` | `MIT` |
| `pdf-lib` | `1.17.1` | `MIT` |
| `re2js` | `2.9.1` | `MIT` |
| `react` | `18.3.1` | `MIT` |
| `react-dom` | `18.3.1` | `MIT` |
| `shiki` | `4.4.3` | `MIT` |
| `simple-mind-map` | `0.14.0-fix.3` | `MIT` |
| `ulid` | `2.4.0` | `MIT` |
| `zod` | `3.25.76` | `MIT` |
| `zustand` | `5.0.15` | `MIT` |

- [Simple Mind Map license](./packages/desktop/app/renderer/public/licenses/simple-mind-map.txt)
- [GenOffice](https://gitcode.com/IntelliOS/GenOffice) © 2026 Mainfunc, Inc.。OpenDesk Office 集成包 © 2026 BitClub。许可证与上游声明随发行包提供，位于 `licenses/opendesk-office/LICENSE` 和 `licenses/opendesk-office/NOTICE`。
- Electron 第三方组件声明随 Electron 发行包提供，文件名为 `LICENSES.chromium.html`。

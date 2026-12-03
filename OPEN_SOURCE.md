# 开源软件清单 / Open-source software inventory

清单涵盖应用的直接运行时依赖、可选平台包、预置搜索二进制，以及随应用构建交付的 Electron、Simple Mind Map 和基于 PPT Master 修改的 GenOffice 演示文稿工作流。包版本来自 pnpm 锁文件，许可证表达式来自对应版本的包元数据；预置搜索二进制使用固定的上游发行版本，PPT Master 使用固定到 GenOffice 集成基线的上游版本。

This inventory covers direct runtime dependencies, optional platform packages, bundled search binaries, and Electron, Simple Mind Map, and the GenOffice presentation workflow adapted from PPT Master that ship with the application. Package versions follow the pnpm lockfile and license expressions follow the resolved package metadata. Bundled search binaries use fixed upstream releases, and PPT Master is pinned to the upstream release used by the GenOffice integration baseline.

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
| `@xmldom/xmldom` | `0.8.15` | `MIT` |
| `anser` | `2.3.5` | `MIT` |
| `clsx` | `2.1.1` | `MIT` |
| `cron-parser` | `5.4.0` | `MIT` |
| `diff` | `8.0.4` | `BSD-3-Clause` |
| `dompurify` | `3.4.15` | `(MPL-2.0 OR Apache-2.0)` |
| `electron` | `44.10.1` | `MIT` |
| `elkjs` | `0.12.1` | `EPL-2.0 OR GPL-3.0-or-later` |
| `fd` | `10.5.2` | `MIT OR Apache-2.0` |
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
| `ppt-master`（GenOffice 适配版 / GenOffice adaptation） | `6.10.1` | `MIT` |
| `re2js` | `2.9.1` | `MIT` |
| `react` | `18.3.1` | `MIT` |
| `react-dom` | `18.3.1` | `MIT` |
| `ripgrep` | `15.0.0` | `MIT OR Unlicense` |
| `shiki` | `4.4.3` | `MIT` |
| `simple-mind-map` | `0.14.0-fix.3` | `MIT` |
| `ulid` | `2.4.0` | `MIT` |
| `zod` | `3.25.76` | `MIT` |
| `zustand` | `5.0.15` | `MIT` |

## 预置 AI 搜索二进制 / Bundled AI search binaries

`fd.exe` 和 `rg.exe` 是未经修改的官方 Windows x64 发行二进制，源代码树中固定存放在 `resources/ai/bin/`，并通过 `resources/ai` 资源目录随安装包交付。AI 工具优先使用这些文件，不再在运行时从网络下载搜索工具。

`fd.exe` and `rg.exe` are unmodified official Windows x64 release binaries. They are pinned in `resources/ai/bin/` and shipped with the installer through the `resources/ai` resource directory. AI tools prefer these files and do not download search tools at runtime.

本清单与上述许可证文本随安装包交付；清单位于 `resources/licenses/OPEN_SOURCE.md`，搜索工具许可证位于 `resources/ai/licenses/`。

| 二进制 / Binary | 版本 / Version | 许可证 / License | 来源 / Source | SHA-256 |
| --- | --- | --- | --- | --- |
| `fd.exe` | `10.5.2` | `MIT OR Apache-2.0` | https://github.com/sharkdp/fd/releases/tag/v10.5.2 | `2FE8ED92C57E0D1B3A84B66CF69EC8FAC15330D0012147A64B4BE521BBDDFA83` |
| `rg.exe` | `15.0.0` | `MIT OR Unlicense` | https://github.com/BurntSushi/ripgrep/releases/tag/15.0.0 | `A286EA6F4D0D8C1C6C2234728CF2D96AFCF371C550086C11E1EA28730DCFB418` |

- [fd MIT license](./resources/ai/licenses/fd-MIT.txt)
- [fd Apache-2.0 license](./resources/ai/licenses/fd-APACHE-2.0.txt)
- [ripgrep MIT license](./resources/ai/licenses/ripgrep-MIT.txt)
- [ripgrep Unlicense](./resources/ai/licenses/ripgrep-UNLICENSE.txt)
- [ripgrep dual-license notice](./resources/ai/licenses/ripgrep-COPYING.txt)

- [Simple Mind Map license](./packages/desktop/app/renderer/public/licenses/simple-mind-map.txt)
- [GenOffice](https://gitcode.com/IntelliOS/GenOffice) © 2026 Mainfunc, Inc.。OpenDesk Office 集成包 © 2026 BitClub。许可证与上游声明随发行包提供，位于 `licenses/opendesk-office/LICENSE` 和 `licenses/opendesk-office/NOTICE`。
- [PPT Master](https://github.com/hugohe3/ppt-master) © 2025-2026 Hugo He。项目包含基于 PPT Master `6.10.1`（提交 `5860bbe22076339160a73f200a0ea02b382fe6ef`）修改并适配 GenOffice 的演示文稿工作流。MIT 许可证文本随 Office 插件提供，位于 [`licenses/ppt-master.txt`](./packages/desktop/app/renderer/public/licenses/ppt-master.txt)。
- Electron 第三方组件声明随 Electron 发行包提供，文件名为 `LICENSES.chromium.html`。

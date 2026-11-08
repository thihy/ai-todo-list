# Tasks

## 1. Contracts and persistence
- [x] 1.1 Add validated application / template / snapshot types, safe rendering, local presets and regression tests for encoding, invalid definitions and snapshot independence.
- [x] 1.2 Add migration, configuration repository, stable instance metadata and atomic saves; verify migration and persistence tests and document the storage contract.
- [x] 1.3 Wire all IPC declarations / allowlist / preload / main operations, discovery, import/export, external opening; verify registration and integration tests.

## 2. User interfaces
- [x] 2.1 Build application grid with recent / pinned shortcuts, template selection, parameter form and preserved drafts; verify real Electron creation, keyboard, error and responsive behavior.
- [x] 2.2 Build Settings → 链接 management, application and template editors, preset creation, discovery and import/export; verify real Electron configuration flows and save failures.
- [x] 2.3 Add compact instance display / open / copy / edit / remove and original-version editing; verify instances survive configuration changes.

## 3. Integration and visual acceptance
- [x] 3.1 Run typecheck, relevant units, build and real Electron end-to-end tests, fix failures and document results.
- [ ] 3.2 Capture all approved scenes and compare product regions against the UX geometry / typography / color / spacing; correct differences and verify the 95% visual target. Current same-content picker comparison remains below target; phase review requested by the user is pending. See docs/application-links.md and artifacts/app-links-fidelity/pixel-report.json.

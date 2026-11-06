## Why

The approved UX review identified wasted task-detail space, hard-to-reach security actions, clipped property menus and weak loading/recovery feedback.

## What Changes

- Compact links, attachments and metadata into a single row with natural wrapping.
- Group security configuration and keep save/check actions visible.
- Retain content on load failure and provide local retry; improve empty-state navigation.
- Keep property menus anchored inside the viewport and preserve full controls at narrow widths.
- Clarify recycle-bin/restore feedback and retain long-title affordances.
- Preserve existing title and progress editing and all unrelated functions.

## Impact

Renderer layout, task query hooks, property menus and recovery notifications only. No storage, network-policy or permission changes.

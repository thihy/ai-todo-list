# Proposal

## Why
Application connections are configured through the UI but unavailable to the assistant. Users want the AI to discover installed protocol handlers, reuse trustworthy templates, and configure connections through the same persisted catalog.

## What Changes
- Expose read, discover, preset, configure, preview and task-instance tools to the AI.
- Share Windows protocol discovery between UI and tools, including cancellation and bounded output.
- Bundle an automatically discoverable application-connections skill.
- Add verified common presets including Outlook and WorkBuddy, distinguishing HTTPS handoff and credentials from native protocols.

## Capabilities
### New Capabilities
- `ai-application-connections`: AI discovery, configuration, rendering, task links and bundled discovery guidance.
### Modified Capabilities
None.

## Impact
Domain tool registration, shared discovery, preset rendering and validation, permission tiers/presentation, bundled skill, regression tests. Existing local application and task-link tables remain authoritative.

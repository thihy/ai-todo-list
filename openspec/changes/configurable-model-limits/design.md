## Context

Pi owns context compaction. The application declares model metadata and supplies a reserve of 20% of capacity. Settings must update both on the next invocation without changing an active loop or making external requests.

## Decisions

- Share defaults and validation between renderer and main. Both limits must be positive safe integers, with output strictly below context.
- Custom instances carry optional contextWindow/maxTokens fields; built-in selections use a provider:model keyed modelLimits map. This preserves separate capacities when users switch models, rather than inheriting a single global limit.
- Old/malformed persisted overrides fall back to existing defaults; invalid new writes fail before changing the limits. Omitted same-model custom values preserve the previous values and API keys.
- Refresh Pi model metadata and apply native SettingsManager compaction overrides before each invocation. The application does not implement summarization or scheduling.
- Numeric draft fields use explicit save and inline errors, preserving drafts on failure. Token counts use exact integers, not ambiguous K units.

## Risks / Trade-offs

User declarations can differ from service limits; help text identifies the local deployment as the source of truth. No automatic provider detection is added. A lower configured capacity can trigger Pi's existing native compaction on the following request.

## Migration Plan

No destructive migration. Missing overrides resolve to 128000/8192; removing overrides restores these defaults. Preserve other settings and API keys.

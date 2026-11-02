# Validation — 2026-11-01

Tested locally with Node 22.16.0, Electron 44.10.1, Pi SDK 0.85.1 and better-sqlite3 13.0.3. The standalone SQLite examples/tests also use Node's built-in SQLite binding.

## Delivered scope

- Independent pet-agent package, typed contracts, coordination, memory/SQLite adapters, optional Pi adapter, built exports and tarball.
- Foreground continuous chat while workers execute; scoped follow-up, structured questions/results, retries, cancellation and durable recovery.
- Cat/dog desktop dialogue in AI待办 using existing thihy_ai_pet media and graph interaction; the reference repository is unchanged.
- Sidebar entry, transparent window, drag, collapse/reopen, character selection, chat/work views, live composer, retry/stop, question/approval presentation, reduced-motion/static fallback and retained valid frames during clip changes.

## Evidence

| Gate | Result and coverage |
| --- | --- |
| Package build and typecheck | Passed; positive/negative contract fixtures are included in the package typecheck |
| Package tests | 13 passed across agent, recovery, SQLite and Pi adapter suites |
| SQLite lifecycle example | Passed from source package and from a tarball installed outside the repository; includes simultaneous chat, ambiguity, question, reopen, answer, failure/retry and final result |
| Independent package install | Final tarball installed in an isolated temporary consumer; core/storage/pi imports succeed without Electron or host source |
| Host typecheck | Passed; see artifacts/pet-typecheck.log |
| Host build | Passed; includes pet.html and media, see artifacts/pet-build.log |
| Relevant host unit tests | 50 passed across pet-media, sdk-session, user-question-listener, startup-ai-async, ai-persona-intent-triage, channels, sdk-domain-tools, runtime-cancel, warmup-ai-runtime, auto-preset-gate and approval-card |
| Electron end-to-end | Passed: tests/e2e/pet-dialogue.spec.ts runs real Electron and Pi SDK with a local OpenAI streaming fixture |
| Desktop lifecycle | E2E covers work delegation, unrelated chat before worker completion, a real SDK question/answer, result delivery, tool allowlists, character identity, alpha pixels sampled across frames, native drag via controlled cursor input, collapse/reopen and process close/reopen |
| Restored model context | A new message after process restart includes the prior user request and delivered worker result in the actual outgoing model context |
| Visual inspection | Reviewed artifacts/pet-dialogue-cat.png and pet-dialogue-dog.png; both show the companion with the dialogue UI |
| Media provenance | All copied images/videos match SHA-256 manifest and graph records; 33 cat and 9 dog clips |
| Accessibility checks | Keyboard activation/Enter/Esc, focus outlines, retained composer, final-response live announcement and 44px control targets; computed foreground/background ratios are 11.82, 5.04, 6.61 and 5.18 for the principal text/button pairs |

## Practical limits

These are local functional and integration checks, not a claim that every repository test or every remote model provider was exercised. No user credentials or paid remote model were used. External side effects remain at-least-once across interruption, so host tools must reconcile real results before replaying non-idempotent work. Pet media remains at its existing runtime resolution. No npm publication, installer publication or OpenSpec archival was performed.

Usage, storage ownership, recovery behavior and rollback are described in docs/pet-agent.md. The package's README describes its API and adapter contract.

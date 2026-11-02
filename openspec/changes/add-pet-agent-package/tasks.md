# Tasks

## 1. Independent package and contracts

- [x] 1.1 Create packages/pet-agent with independent build, type declarations, test commands and core/storage/pi exports; verify build and an import-boundary check pass.
- [x] 1.2 Define typed conversation inputs, authorized work, assignments, reports, attention, events and adapter contracts, including stable message/effect IDs and attempt generations; verify valid and invalid adapter fixtures through typechecking.
- [x] 1.3 Document work authorization and Todo separation, following the reference prototype's ideas and preserving attribution for any reused source; verify the API guide covers each public contract.

## 2. Durable coordination

- [x] 2.1 Implement work acceptance, retry, cancellation and report transitions; verify scope checks, retry history and stale-attempt rejection with transition tests and document the state model.
- [x] 2.2 Implement follow-up routing and acknowledged delivery; verify ambiguous routing, duplicate inputs and retry identifiers with routing tests.
- [x] 2.3 Implement in-memory and injected-SQLite storage, effects/receipts, bounded retries and schema checks; verify adapter contract and transaction-failure tests and document the connection contract.
- [x] 2.4 Implement concurrency and event wakeups; verify saturated queues admit reserved human continuations and background work retains its slot.
- [x] 2.5 Implement shutdown/reopen recovery; verify fault-boundary tests preserve committed inputs and reject stale callbacks, and document recovery guarantees.

## 3. Runtime adapter and headless demonstration

- [x] 3.1 Verify Pi 0.85.1 APIs and implement optional adapter; verify separate sessions, serialized prompts and host tool factories through adapter tests and document compatibility.
- [x] 3.2 Provide public work tools and structured reports/questions; verify main chat continues during execution and answers resume the intended work through runtime tests.
- [x] 3.3 Add a deterministic headless example demonstrating long work, simultaneous chat, scoped follow-up, user answer, final delivery and recovery; document future desktop event mapping.

## 4. Verification and delivery

- [x] 4.1 Run the full headless lifecycle scenario combining parallel chat, scoped follow-up, clarification, retry and final delivery; verify the event transcript against expected outcomes.
- [x] 4.2 Run recovery with the selected real SQLite binding across close/reopen and queued delivery; verify no accepted input is lost and cancelled work is not republished.
- [x] 4.3 Typecheck, test and build the independent package; pack and install it into an external temporary consumer to verify exports and absence of Electron/host imports.
- [x] 4.4 Run relevant host checks if build configuration changes, and record tested Pi/storage versions, remaining integration steps and rollback instructions.

## 5. Desktop conversation integration

- [x] 5.1 Import existing cat/dog graphs and media with provenance; verify every runtime image/video hash and media counts.
- [x] 5.2 Connect pet-agent through public package exports to host Pi sessions, tools, permission boundaries and persistent dialogue; verify real SDK delegation and follow-up questions in Electron.
- [x] 5.3 Build transparent window, sidebar entry, chat/work tabs, live composer, character switch, click/drag/collapse, retry/stop and reduced-motion fallback; verify typecheck, rendered screenshot and Electron UI interactions.
- [x] 5.4 Verify application close/reopen preserves character, conversation identity, delivered work and model context without duplicate work; document use and validation evidence.

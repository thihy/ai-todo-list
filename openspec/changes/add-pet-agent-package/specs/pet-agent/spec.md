# Pet Agent

## Purpose

Provide an independently consumable desktop companion agent engine that sustains conversation while coordinating durable long-running work, routes follow-up messages to the correct execution, and delivers useful results without coupling work ownership to one model session or pet appearance.

## ADDED Requirements

### Requirement: Independent package
The system SHALL expose `pet-agent` as an independently buildable and consumable package with typed public interfaces. Its core SHALL operate without a desktop renderer, a particular model runtime, or a Todo database.

#### Scenario: Headless consumer
- **WHEN** a separate Node consumer imports the built package and provides its adapters
- **THEN** it can submit messages, inspect work and receive events without importing application source files or loading Electron

### Requirement: Continuous foreground conversation
The system SHALL keep the main conversation available while accepted work executes asynchronously. Appearance changes SHALL preserve conversation and work identity.

#### Scenario: Chat during execution
- **WHEN** a worker is executing long work and the user submits an unrelated question
- **THEN** the main conversation can answer without waiting for worker completion

### Requirement: Authorized work independent of execution
The system SHALL persist work scope and authorization separately from individual execution attempts. Ordinary conversation SHALL NOT silently create user Todos. Execution authority SHALL NOT exceed the host-granted scope and tool permissions.

#### Scenario: Retry an execution
- **WHEN** execution fails and the user requests retry within the original scope
- **THEN** a new attempt belongs to the same work record and preserves prior reports

#### Scenario: Wider request
- **WHEN** a follow-up expands beyond the authorized scope
- **THEN** the system requests the required authorization before executing that expansion

### Requirement: Follow-up routing
The system SHALL route explicitly linked follow-ups to their work, retain delivery state and request clarification when work attribution is ambiguous. It SHALL deduplicate inbound messages by stable message identifier.

#### Scenario: Ambiguous follow-up
- **WHEN** multiple work records are active and an unlinked message could refer to several
- **THEN** the system asks which work is intended and does not deliver it to an arbitrary worker

#### Scenario: Repeated inbound delivery
- **WHEN** the same message identifier is received twice
- **THEN** only one logical input and no duplicate work is created

### Requirement: Structured progress and attention
The system SHALL distinguish progress, waiting, ready, blocked and failed reports, and explicit questions awaiting a person. It SHALL retain routine progress for inspection and notify the conversation when a result, actionable failure or required answer arrives.

#### Scenario: Worker needs an answer
- **WHEN** an executor reports a structured question
- **THEN** the main agent presents the question and the answer can resume the same work

### Requirement: Durable recovery and cancellation
The system SHALL persist accepted work, queued inputs, attempts and outbound delivery identifiers. On restart it SHALL reconcile interrupted execution without claiming that terminated processes kept running. Cancellation SHALL prevent stale attempt callbacks from resuming work or publishing a new final result.

#### Scenario: Restart before acknowledgement
- **WHEN** the host restarts after committing an input but before its delivery is acknowledged
- **THEN** the input remains pending and retries use the same delivery identifier

#### Scenario: Late completion after cancel
- **WHEN** a cancelled attempt returns a result
- **THEN** the result is retained as history without restarting work or sending it as a successful delivery

### Requirement: Bounded execution with responsive user input
The system SHALL bound concurrent execution and reserve capacity for continuing existing work from a human message. It SHALL NOT occupy the main model turn polling for worker completion.

#### Scenario: Full queue
- **WHEN** ordinary execution capacity is full and a person answers a waiting work item
- **THEN** the continuation is eligible for reserved capacity ahead of newly queued work

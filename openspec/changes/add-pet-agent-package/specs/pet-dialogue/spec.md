# Pet Dialogue

## Purpose

Provide a usable desktop companion conversation surface using the existing reviewed cat and dog assets, retaining one continuous agent identity across appearance changes and keeping users able to converse, inspect execution and intervene while long work runs in the background.

## ADDED Requirements

### Requirement: Desktop pet entry and interaction
The application SHALL provide a visible entry to open a transparent pet window, allow click or keyboard activation of chat, support dragging within the display work area, and allow hiding and reopening the pet.

#### Scenario: Open and collapse
- **WHEN** the user activates the sidebar pet entry and then collapses the chat
- **THEN** the pet remains visible and chat can be reopened through its accessible activation control

### Requirement: Continuous conversation and appearance
The pet SHALL use the application's configured model, stream and retain conversation, preserve conversation identity while switching cat/dog, and keep the composer available while work runs. Missing model configuration and failed replies SHALL have visible recovery guidance.

#### Scenario: Switch during conversation
- **WHEN** the user switches from cat to dog after exchanging messages
- **THEN** the same conversation and work history remain visible and the dog media is rendered

### Requirement: Work interaction and results
The pet SHALL expose work state, results, scoped follow-up, retry and stop actions. It SHALL display executor questions and permission requests so users can continue the correct execution. Stopping a main reply SHALL remain distinct from cancelling work.

#### Scenario: Background execution
- **WHEN** the pet has delegated a long request and the user sends an unrelated greeting
- **THEN** it can answer the greeting before the work finishes and display the work result when available

### Requirement: Persistent desktop state and verified media
The pet SHALL restore its selected character, conversation and work history across restart, use the existing reviewed media with verifiable provenance, and provide static fallback for reduced motion or animation failure.

#### Scenario: Restart after delivery
- **WHEN** the application restarts after a work result was delivered
- **THEN** the selected character, original conversation identity and delivered result remain available without duplicate work creation

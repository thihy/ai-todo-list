## Purpose

Make manual automation start real AI execution with prompt observable state and reliable results rather than treating creation of a conversation as successful execution.

## ADDED Requirements

### Requirement: Run receipt and actual outcomes
Manual execution SHALL immediately return a persisted run receipt, prevent duplicate overlapping runs, and show running, completed or failed status plus actual result/error in the automation UI.

#### Scenario: Model work is still running
- **WHEN** a user manually runs an automation whose response is delayed
- **THEN** dispatch returns a running receipt without waiting for the model, and the UI updates when execution settles

### Requirement: Execute saved instructions
The model SHALL receive saved automation instructions as work to execute now, with the automation's saved permission preset, without recreating its schedule. Ordinary chat confirmation rules SHALL remain unchanged.

#### Scenario: Execute a shell automation
- **WHEN** a fully authorized automation requests a PowerShell file write
- **THEN** the real tool runs and the resulting file and tool history confirm execution

### Requirement: Unattended interaction failure
Unattended execution SHALL fail promptly and visibly when additional user input or approval is required, without inventing consent or reporting success.

#### Scenario: Missing permission
- **WHEN** an automation requests a tool requiring additional approval
- **THEN** its run records an actionable failure and no invisible approval timeout is left pending

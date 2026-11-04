## ADDED Requirements

### Requirement: Follow the selected task
The assistant SHALL offer a toolbar toggle for switching to the selected task's dedicated conversation.

#### Scenario: Distinguish linking from following
- GIVEN the toolbar shows the task-link toggle
- WHEN linking is disabled, enabled and following, or enabled and detached
- THEN it shows a gray chain, green chain, or green broken chain, respectively

#### Scenario: Return to a previously selected task
- GIVEN automatic linking is enabled and task A has a conversation
- WHEN the user selects task B and then returns to A
- THEN the assistant opens A's existing conversation by task ID

#### Scenario: Preserve manual navigation
- GIVEN the user opens history or starts a new chat manually
- WHEN the selected task changes with automatic linking enabled
- THEN the assistant resumes following the selected task

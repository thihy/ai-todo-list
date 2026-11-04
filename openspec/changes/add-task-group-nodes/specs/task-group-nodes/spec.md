## ADDED Requirements

### Requirement: Group creation and content

The application SHALL allow users to create a group at the root or beneath an active group. Groups SHALL support tags, links, attachments and documents.

#### Scenario: Create an empty group and organize tasks later

- GIVEN the user has opened the group form next to the new-task button or used a group's dedicated folder action
- WHEN the user submits a title
- THEN the application SHALL persist the group at the selected level and allow tracked tasks and groups beneath it

#### Scenario: A tracked task exposes child task creation

- GIVEN the user opens the row actions of a tracked task
- WHEN they create a child
- THEN the plus action SHALL open the child task input and group creation SHALL be unavailable beneath that task

### Requirement: Tracking boundaries

Groups SHALL have no tracking controls in the UI and SHALL be excluded from task counts, task planning and the floating task window.

#### Scenario: Show only tracked items in the floating window

- GIVEN a group contains an open task
- WHEN the floating window lists open tasks
- THEN the open task SHALL appear independently of the group

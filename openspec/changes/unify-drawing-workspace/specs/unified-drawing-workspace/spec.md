## ADDED Requirements
### Requirement: One task drawing workspace
The application SHALL use the current task document workspace for manual selection, AI activation, and legacy drawing links.

#### Scenario: AI activates an existing drawing
- **WHEN** the drawing host opens a specific existing drawing
- **THEN** the owning task workspace selects that exact drawing tab and mounts its live editor
- **AND** no legacy drawing-list sidebar is displayed

#### Scenario: Legacy bookmarked drawing
- **WHEN** a user opens a legacy task drawing link
- **THEN** the application opens the corresponding task document tab and normalizes the URL

### Requirement: Selection remains under user control
The application SHALL preserve ordinary document switching, fullscreen selection and remembered task tabs after an external drawing request.

#### Scenario: Switch away after activation
- **WHEN** the user clicks a different drawing or progress tab after AI activation
- **THEN** that tab remains selected and a later activation can select a drawing again

#### Scenario: Switch task or fullscreen mode
- **WHEN** a drawing is activated on another task or fullscreen mode changes
- **THEN** the requested drawing remains associated with its real owning task and its selection is persisted

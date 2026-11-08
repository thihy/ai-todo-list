# App DeepLink Connections

## Purpose
Provide reusable local application identities and parameterized link templates so users can save stable links to application content on their tasks without memorizing URI syntax or losing existing references when configuration changes.

## ADDED Requirements

### Requirement: Application configuration
The system SHALL manage named, independently iconed applications and multiple named, independently iconed, versioned link templates with typed parameters, required flags, defaults and previews in Settings → 链接. It SHALL support enable, disable, edit, copy, test, delete, import, export, manual creation and creation from local application presets.
#### Scenario: Configuration lifecycle
- **WHEN** a user creates an application from a preset and edits a template
- **THEN** the copied local configuration is independently editable and existing instances are unchanged
#### Scenario: Invalid import
- **WHEN** an imported configuration contains unsafe protocols or invalid parameters
- **THEN** no partial configuration is saved and the reason is shown with input preserved

### Requirement: Phone style application selection
The system SHALL retain web and local file links, provide recent and pinned application shortcuts above an icon-and-name grid of all enabled applications with at most four columns, then show template selection and a generated parameter form with preview. Back navigation SHALL preserve drafts.
#### Scenario: Save connection
- **WHEN** a user selects an application and template and enters valid parameters
- **THEN** the preview is encoded safely and saving stores the instance without opening the application, then updates recent usage
#### Scenario: Pin and search
- **WHEN** a user pins an application or searches its name
- **THEN** the pinned shortcut persists and the grid filters with an actionable empty state

### Requirement: Stable instance lifecycle
The system SHALL retain rendered URL, parameters, application and template identity, icons and version snapshots on each instance. Users SHALL open, copy, edit parameters and remove instances independently of configuration.
#### Scenario: Deleted template
- **WHEN** the source template is edited, disabled or removed
- **THEN** the saved instance URL and original editable parameters remain available without silent migration

### Requirement: Direct DeepLink entry
The application link picker SHALL offer inline entry of an application URI without requiring application or template configuration.
#### Scenario: Recognize a pasted address
- **WHEN** one enabled template can reproduce the pasted address exactly
- **THEN** the picker previews the application and template, and saving stores the template snapshot and recovered parameters
- **WHEN** no unique template can reproduce a valid application URI
- **THEN** the picker previews the recognized application or an unknown application, lets the user choose an icon, and preserves the address as entered
#### Scenario: Save and open a direct DeepLink
- **WHEN** a user saves a valid application URI
- **THEN** the link is stored on the task without launching the handler
- **WHEN** the user activates the saved link
- **THEN** the registered system handler receives the saved URI, or the user sees an error if the handler is unavailable

### Requirement: Evidence based discovery
The system SHALL discover registered local Windows URI handlers without launching them, distinguish known local template definitions from unknown protocols, and require confirmation to create configuration. It SHALL not overwrite existing configurations during discovery or import.
#### Scenario: Unknown protocol
- **WHEN** a handler is registered without a known definition
- **THEN** the candidate can be configured manually and the UI does not invent template paths or parameters

### Requirement: Complete visual and interaction states
The system SHALL follow the approved UX for grid, settings split layout, editors and compact instance rows, with loading, empty, error, focus, save and retry states, keyboard navigation and responsive scrolling without clipping.
#### Scenario: Failed save
- **WHEN** configuration or instance saving fails
- **THEN** input remains visible, success is not shown, and the user can correct or retry

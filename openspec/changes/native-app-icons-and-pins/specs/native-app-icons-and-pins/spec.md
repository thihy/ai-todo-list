## ADDED Requirements
### Requirement: Users can use native application icons
The application SHALL extract a registered application icon or a user-selected program file icon without launching it, preserve the icon in saved app and link snapshots, and retain existing SVG choices.
#### Scenario: Select a program file
- **WHEN** the user extracts a program icon and saves the configuration
- **THEN** its embedded PNG renders in application selection and survives reloading.
#### Scenario: Browse Windows applications while editing a draft
- **WHEN** the user opens the icon menu and chooses to browse local applications
- **THEN** a searchable list from Windows AppsFolder opens independently of the protocol field.
- **WHEN** the user selects an entry and confirms its icon preview
- **THEN** the editor applies the icon, fills the application name only if blank, and preserves the protocol.
- **WHEN** the user cancels the picker
- **THEN** the editor preserves the draft.
#### Scenario: Extraction fails or is canceled
- **WHEN** no icon is available or the file picker is canceled
- **THEN** the existing draft icon is preserved and failure is explained when applicable.
### Requirement: Pin management has explicit entry points
The application SHALL offer an Add application action in an empty pinned section and a named manage action when populated.
#### Scenario: Pin through the chooser
- **WHEN** the user selects an application in the pinned chooser
- **THEN** it appears in the pinned section, and toggling again removes only its pinned preference.

### Requirement: Application icons express application categories
The application editor SHALL offer generic application, assistant, notes, mail, calendar, communication, browser and development application symbols rather than editing-action icons. A stale main process error SHALL explain that an application restart is needed instead of displaying an undeclared-channel message alone.
#### Scenario: Select an application category
- **WHEN** the user edits an application icon
- **THEN** application categories have descriptive names and action glyphs are not offered as application choices; template action icons remain available in their own editor.

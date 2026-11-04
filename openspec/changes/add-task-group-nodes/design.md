## Design

Add an explicit group kind to the existing records. A defaulted SQLite column keeps old records and existing create callers compatible. Storage fields required by the old schema remain internal defaults for groups. The repository rejects changes to their tracking fields.

Reuse both tree densities and the existing folder SVG. A group can be a root, a child or an empty leaf. Its default Markdown document appears as an overview. A group can appear as hierarchy context around a tracked child in the Today tree.

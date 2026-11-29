# Twizted Studio

An offline-first, mobile writing studio for managing multiple books and complete story worlds.

## Product direction

Twizted Studio is being developed as a real mobile application, with Android as the first-class development and testing target. The architecture should remain portable to iOS where practical.

### Core principles
- Local-first: manuscripts and project data remain on the device by default.
- Offline capable: writing, organizing, searching, versioning, importing supported files, and exporting must not require a network connection.
- Writer-controlled: imported material is analyzed and proposed for placement; nothing is moved, replaced, or overwritten without approval.
- Project separation: every book has its own manuscript, versions, notes, and Story Bible.
- Explicit connectivity: online research is user-initiated and clearly separated from offline writing tools.
- Recoverability: backups, restore, and version history are foundational, not afterthoughts.

## Planned workspaces
- Library and dashboard
- Manuscript editor
- Chapters and scenes
- Outlines and plot arcs
- Story Bible: characters, locations, lore, factions, objects, relationships, and timelines
- Notes and research
- Version history and comparison
- Import review and organization
- Preview and export
- Backup, restore, and storage management

## Development approach
Development is organized into small, verifiable milestones. Each milestone should include implementation, automated checks where practical, and a concise acceptance checklist. Never report a feature as complete until it is implemented and tested.

## Initial implementation priorities
1. Establish the mobile app shell, navigation, theme, and local persistence.
2. Implement book/library creation and project isolation.
3. Implement chapter/scene organization and a reliable writing editor.
4. Add immutable manuscript snapshots and named working versions.
5. Build the interconnected Story Bible.
6. Add safe import review, preview, and export.
7. Add backup/restore and optional online research integration.

## Privacy
No mandatory account, analytics, or cloud sync is part of the initial product. Network features must be opt-in and user initiated.

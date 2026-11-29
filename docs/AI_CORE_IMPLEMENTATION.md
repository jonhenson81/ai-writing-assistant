# AI Core implementation status

## Connected runtime

- `llama.rn` provides the native llama.cpp bridge for local GGUF inference on Android and iOS.
- The project uses React Native's New Architecture, as required by current llama.rn releases.
- The native bridge is pinned to `llama.rn` `0.13.0-rc.12`, a release-candidate build. Treat the integration as experimental until native builds and real-device tests pass on Android and iOS.
- A single `LocalModelSession` retains the native context between requests, avoiding model reloads for every turn. GPU layer offload is optional; if native GPU initialization fails, the runtime retries in CPU mode.
- The writer imports a GGUF file through the platform document picker. Twizted Studio copies it into app-private document storage and records its local URI and size in SQLite.
- AI Core chat sends the current book brief, saved Story Bible character canon, story blueprint, a bounded manuscript excerpt, and recent book-scoped messages to the local model. Tokens stream into the conversation. No remote inference endpoint is configured.

## Book workflow now implemented

1. Save an AI-assisted book brief locally, including genre, editable chapter/word targets, tone, POV, audience, themes, setting, cast, ending preference, and content boundaries.
2. Generate a structured story blueprint with a high-level plan and chapter outlines in batches of eight.
3. Persist the proposed blueprint locally, display the chapter outline for review, and sync generated character goals, conflicts, and arcs into the book's editable Story Bible without overwriting non-empty writer-authored fields.
4. Draft the next missing chapter or generate all remaining chapters sequentially. Each chapter is saved immediately as a separate draft, so a later failure or app interruption does not discard earlier completed chapters. The drafting helper uses the book brief, chapter plan, character canon, continuity constraints, and previous chapter ending.
5. Check the chapter word count against the requested target; continue drafting in bounded continuation passes when the output is short, and clearly flag drafts that still fall below 90% of target.
6. Keep chapter drafts separate from the approved manuscript. Writers can edit or regenerate individual chapters; each edit/regeneration creates a new chapter version. Approval replaces matching numbered manuscript chapters while preserving pre-existing manual text and a rollback snapshot.
7. Propose a whole-book revision by rewriting each chapter in bounded passage chunks to fit mobile context limits, save it as a pending candidate, and require explicit approval or rejection. A candidate is tied to its base snapshot; promotion is blocked if the manuscript or chapter drafts changed after the candidate was created. Approval creates a named manuscript version; the pre-revision snapshot remains available.

## Safety and data boundaries

- GGUF models are selected by the writer and stored in the app's private document directory.
- No cloud account, remote inference, or online research is required by these workflows.
- A missing model is treated as an unavailable inference provider; the app does not fabricate assistant responses.
- The local model context is retained across chat and drafting requests and released when the studio screen is unmounted.
- Story plans and drafts are persisted per book. The database has separate tables for generation jobs, blueprint revisions, chapter versions, manuscript versions, and revision candidates.

## Remaining engineering work

- Build and device-test the native runtime and GGUF import path on Android and iOS.
- Add model metadata beyond the GGUF header and memory-aware context settings. Imports now check available storage, use a unique temporary destination, and validate the GGUF header before updating the active model record; the previous model is retained if import or database update fails.
- Add richer continuity review, chapter-level comparison, and cross-book story-bible search. Per-chapter editing, regeneration, versioning, and manuscript assembly are implemented.
- Improve candidate comparison with word-count and chapter-level diffs. Pending candidates, explicit approve/reject, named snapshots, and restore controls are implemented.
- Markdown manuscript import/export is implemented through the device share sheet; full-project backup/restore and database migration tests remain.
- Add automated TypeScript and pipeline tests, then produce signed distribution builds.

## Verification status

GitHub Actions is currently failing before any job steps execute. The recent runs create a job but report no executed steps and no runner assignment. This means the TypeScript check, Expo prebuild, and Android Gradle build have not run; no APK is verified yet.

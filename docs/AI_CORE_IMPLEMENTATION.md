# AI Core implementation status

## Connected runtime

- `llama.rn` provides the native llama.cpp bridge for local GGUF inference on Android and iOS.
- The project uses React Native's New Architecture, as required by current llama.rn releases.
- The native bridge is pinned to `llama.rn` `0.13.0-rc.12`, a release-candidate build. Treat the integration as experimental until native builds and real-device tests pass on Android and iOS.
- A single `LocalModelSession` retains the native context between requests, avoiding model reloads for every turn.
- The writer imports a GGUF file through the platform document picker. Twizted Studio copies it into app-private document storage and records its local URI and size in SQLite.
- AI Core chat sends the current book brief, a bounded manuscript excerpt, and recent book-scoped messages to the local model. Tokens stream into the conversation. No remote inference endpoint is configured.

## Book workflow now implemented

1. Save an AI-assisted book brief locally.
2. Generate a structured story blueprint with a high-level plan and chapter outlines in batches of eight.
3. Persist the proposed blueprint locally and display the chapter outline for review.
4. Draft the next missing chapter as a separate chapter draft. The drafting helper uses the book brief, chapter plan, character canon, continuity constraints, and previous chapter ending.
5. Check the chapter word count against the requested target and flag drafts that fall materially short.
6. Keep chapter drafts separate from the approved manuscript. Revisions and promotion must remain explicit.\n7. Propose a whole-book revision by rewriting chapter sections in bounded calls, save it as a pending candidate, and require explicit approval or rejection. Approval creates a named manuscript version; the pre-revision snapshot remains available.

## Safety and data boundaries

- GGUF models are selected by the writer and stored in the app's private document directory.
- No cloud account, remote inference, or online research is required by these workflows.
- A missing model is treated as an unavailable inference provider; the app does not fabricate assistant responses.
- The local model context is retained across chat and drafting requests and released when the studio screen is unmounted.
- Story plans and drafts are persisted per book. The database has separate tables for generation jobs, blueprint revisions, chapter versions, manuscript versions, and revision candidates.

## Remaining engineering work

- Build and device-test the native runtime and GGUF import path on Android and iOS.
- Add model metadata beyond the GGUF header, free-space checks, and memory-aware context settings. Model replacement now validates a temporary copy before replacing the existing file.
- Add per-chapter editing, regeneration controls, richer continuity review, and chapter-level comparison. Draft approval and manuscript assembly are implemented.
- Improve candidate comparison with word-count and chapter-level diffs. Pending candidates, explicit approve/reject, named snapshots, and restore controls are implemented.
- Add robust backup/export/import and database migration tests.
- Add automated TypeScript and pipeline tests, then produce signed distribution builds.

## Verification status

GitHub Actions is currently failing before any job steps execute. The recent runs create a job but report no executed steps and no runner assignment. This means the TypeScript check, Expo prebuild, and Android Gradle build have not run; no APK is verified yet.

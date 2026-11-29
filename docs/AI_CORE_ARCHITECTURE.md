# Twizted Studio — AI Core architecture

## Product role

AI Core is the book-development partner and orchestrator for a complete project. It is not limited to sentence completion or rewriting a paragraph. It supports concept development, planning, drafting, discussion, continuity-aware revision, and whole-manuscript restructuring.

## Two creation paths

1. **Manual project:** The writer creates a project, writes/imports material, and optionally invites AI Core to help plan or revise it.
2. **AI-assisted project:** The writer fills a guided brief. Minimum useful fields are working title and premise; optional fields include genre, audience, total chapters, target words per chapter, tone, point of view, themes, setting, cast, content boundaries, and ending preference.

The assistant must ask targeted follow-up questions when essential information is missing, but should offer sensible editable defaults instead of forcing every field.

## Conversation workspace

Each book has a persistent, book-scoped AI conversation. It must support:
- brainstorming and clarifying questions;
- discussing the book's direction at any point;
- requests to change plot, tone, pacing, characters, themes, point of view, or ending;
- requests to revise a chapter, selected range, story plan, or the entire book;
- assistant proposals that identify affected chapters and continuity risks;
- explicit approval before a proposed rewrite replaces any current material.

Conversation history is stored locally and remains attached to its book. A project-level conversation may exist before the first manuscript is generated.

## Generation pipeline

1. Validate and normalize the brief.
2. Produce a structured story blueprint: premise, promise to the reader, themes, setting rules, cast, character arcs, central conflict, plot arcs, chapter-by-chapter outline, and continuity constraints.
3. Show the blueprint for review and allow discussion/changes.
4. Generate chapter drafts in bounded batches, not one unbounded response.
5. Check chapter word targets, outline coverage, character facts, chronology, and unresolved threads.
6. Save generated material as a new draft/version; never silently overwrite approved text.
7. Let the writer continue the conversation and request targeted or whole-book revisions.

## Whole-book revision safety

A whole-book edit is a proposed revision, not an in-place destructive operation:
- snapshot the current manuscript and relevant Story Bible state;
- record the writer's requested direction and scope;
- create a new candidate version;
- preserve chapter boundaries and metadata;
- run consistency and word-count checks;
- present a change summary and version comparison;
- require explicit approval to promote the candidate;
- retain rollback to every prior named version.

The writer may choose to revise the whole book, selected chapters, or only selected passages. A revision may also update the outline and Story Bible, but those linked changes must be previewed and approved.

## Offline-first AI

All project data and conversation history remain local by default. AI Core must use a provider-neutral inference interface:
- **Local model provider:** preferred offline path; model download is an explicit, one-time user action with clear storage and device requirements.
- **Optional remote provider:** disabled by default and used only after the writer explicitly enables it and chooses to send the relevant content.
- **No-provider state:** the app must clearly explain that AI generation is unavailable until a model/provider is configured. Never simulate a generated answer or imply that a model ran when it did not.

The UI must distinguish ordinary local app operations from actual model inference and from any optional network operation.

## Current implementation status

The first AI Core screen and local persistence scaffolding are present in the app:
- brief fields for title, genre, chapter count, target chapter length, tone, point of view, audience, and premise;
- local book brief storage;
- book-scoped message persistence;
- explicit notice that inference is not yet connected;
- database tables reserved for manuscript version history.

This is foundation work only. A functioning local inference provider, structured blueprint generation, chapter drafting, message streaming, retrieval of book context, and candidate-version comparison remain implementation tasks.

## Acceptance criteria

- User can start manually or through the AI-assisted brief.
- A project can have a conversation before any manuscript exists.
- AI Core can ask clarifying questions and preserve the answers in the brief.
- The writer can change direction after drafting begins.
- Full-book revision creates a separate candidate and never destroys the current manuscript.
- Writer can compare, approve, reject, and restore versions.
- Each book's messages and Story Bible remain isolated from other books.
- Core project management, writing, history, and export work offline.
- Remote inference/research never occurs without explicit user consent.

# Expo SQLite WorkflowExecutionStore Prototype

**Status:** isolated prototype; debug-only test invocation is wired into the development UI, but the adapter is not used by production app workflows  
**Contract source:** `jonhenson81/CoreAI@cac1f9414e8862ed72167f531cfce149d958e490`

## Files

- `contract.ts` mirrors the CoreAI workflow execution interfaces and records the exact source commit.
- `expo-sqlite-store.ts` implements the contract against the host-provided `SQLiteDatabase`.
- `ensureWorkflowExecutionSchema(db)` creates an additive, dedicated `workflow_executions` table. It is explicit and is not called from `App.tsx`.
- `ExpoSqliteWorkflowExecutionStore` does not open or close the database. The host owns the `SQLiteProvider` connection and lifecycle.

## Atomicity design

- Create is a single parameterized INSERT protected by the table's unique primary key.
- Lease acquisition, checkpoint, and release use `withExclusiveTransactionAsync`.
- Every statement inside an exclusive transaction uses only its `txn` connection.
- Each compare-and-swap is a conditional UPDATE with the run ID, expected revision, status, lease owner, and expiry predicates in SQL.
- Affected-row count must be exactly one for success.
- The updated row is read on the same transaction connection before commit, then returned only after commit succeeds.
- SQLITE_BUSY / locked errors receive a bounded retry. Compare-and-swap predicates are retained on every retry.

## Deliberate limits

- No production workflow integration or database migration invocation. The only UI addition is a debug-build-only conformance test control.
- No use or modification of the existing `generation_jobs` table.
- No manuscript, chapter, revision, or Story Bible fields are stored here.
- No production-readiness claim. Real Android SQLite contention, process-death, and lifecycle tests remain required.
- This module is an adapter spike. Its behavior must pass the canonical Atlas scenarios before integration.

## First verification

Run `npm ci`, `npx expo install --check`, `npx expo-doctor`, `npx tsc --noEmit`, and the Android prebuild/build workflow. Static compilation is not a substitute for the native SQLite conformance run. The CI debug APK is configured to embed its JavaScript bundle so it can launch without a separately running Metro server; the build verifies `assets/index.android.bundle` is present before upload.


## Native conformance runner

`native-conformance.ts` runs the 14 stable Core scenarios plus Durable and Migration profiles through the actual `expo-sqlite` module. It opens a dedicated database name supplied by the caller (or creates a unique disposable name), drops only that database's `workflow_executions` table, and then exercises the adapter.

The runner is exported as `runExpoSqliteWorkflowStoreConformance(databaseName?)`. A development-only `RUN SQLITE TESTS` control in the app header invokes it in debug builds only. It returns a structured report with stable scenario IDs, passed/failed counts, and failure messages.

Do not pass `twizted-studio.db` or any database containing user data. The native runner is not wired into app startup or normal writing workflows. The debug-only invocation path exists, but an Android device run is still required before claiming host conformance.

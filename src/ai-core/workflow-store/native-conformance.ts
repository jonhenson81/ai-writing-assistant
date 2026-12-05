import { openDatabaseAsync, type SQLiteDatabase } from "expo-sqlite";
import {
  ensureWorkflowExecutionSchema,
  ExpoSqliteWorkflowExecutionStore,
} from "./expo-sqlite-store";
import type {
  WorkflowExecutionCheckpoint,
  WorkflowExecutionRecord,
} from "./contract";

export interface NativeConformanceCase {
  id: string;
  status: "passed" | "failed";
  message?: string;
}

export interface NativeConformanceReport {
  databaseName: string;
  passed: number;
  failed: number;
  cases: NativeConformanceCase[];
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function expectReject(promise: Promise<unknown>, expectedMessage: string): Promise<void> {
  try {
    await promise;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    assert(message === expectedMessage, `Expected ${expectedMessage}, received ${message}`);
    return;
  }
  throw new Error(`Expected rejection: ${expectedMessage}`);
}

function makeRecord(runId: string, overrides: Partial<WorkflowExecutionRecord> = {}): WorkflowExecutionRecord {
  return {
    schemaVersion: 1,
    runId,
    workflowId: "native-conformance",
    workflowVersion: "1.0.0",
    workflowDefinition: { id: "native-conformance", steps: [{ id: "step-1" }] },
    inputs: { prompt: "test" },
    outputs: {},
    completedSteps: [],
    attemptsByStep: {},
    status: "running",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    revision: 0,
    lease: null,
    ...overrides,
  };
}

function makeCheckpoint(overrides: Partial<WorkflowExecutionCheckpoint> = {}): WorkflowExecutionCheckpoint {
  return {
    outputs: { result: "saved" },
    completedSteps: ["step-1"],
    currentStepId: "step-2",
    attemptsByStep: { "step-1": 1 },
    updatedAt: "2026-01-01T00:02:00.000Z",
    leaseExpiresAt: "2026-01-01T00:10:00.000Z",
    ...overrides,
  };
}

async function runCase(
  cases: NativeConformanceCase[],
  id: string,
  operation: () => Promise<void>,
): Promise<void> {
  try {
    await operation();
    cases.push({ id, status: "passed" });
  } catch (error) {
    cases.push({
      id,
      status: "failed",
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * Runs the shared Core 14 scenarios against the actual Expo SQLite native module,
 * then exercises close/reopen durability and idempotent initialization.
 *
 * IMPORTANT: databaseName must identify a disposable, dedicated test database.
 * The runner drops only its own workflow_executions table before starting.
 * It never opens or changes Twizted's production database.
 */
export async function runExpoSqliteWorkflowStoreConformance(
  databaseName = `workflow-store-conformance-${Date.now()}.db`,
): Promise<NativeConformanceReport> {
  const cases: NativeConformanceCase[] = [];
  let db: SQLiteDatabase | null = null;
  let sequence = 0;
  const id = () => `native-${++sequence}`;

  try {
    db = await openDatabaseAsync(databaseName);
    await db.execAsync("DROP TABLE IF EXISTS workflow_executions");
    await ensureWorkflowExecutionSchema(db);
    let store = new ExpoSqliteWorkflowExecutionStore(db);

    await runCase(cases, "WFSTORE-CORE-001", async () => {
      const runId = id();
      await store.create(makeRecord(runId, { outputs: { nested: { value: 7 } } }));
      const saved = await store.get(runId);
      assert(saved?.runId === runId, "created record did not round-trip");
      assert((await store.get("missing-run")) === null, "missing ID did not return null");
    });

    await runCase(cases, "WFSTORE-CORE-002", async () => {
      const runId = id();
      await store.create(makeRecord(runId));
      await expectReject(store.create(makeRecord(runId)), "workflow-run-already-exists");
    });

    await runCase(cases, "WFSTORE-CORE-003", async () => {
      const runId = id();
      await store.create(makeRecord(runId, { outputs: { nested: { value: 7 } } }));
      const first = await store.get(runId);
      assert(first !== null, "record missing");
      (first.outputs.nested as { value: number }).value = 99;
      const second = await store.get(runId);
      assert((second?.outputs.nested as { value: number }).value === 7, "read mutation leaked into persisted state");
    });

    await runCase(cases, "WFSTORE-CORE-004", async () => {
      const runId = id();
      await store.create(makeRecord(runId));
      const leased = await store.acquireLease({
        runId, ownerId: "worker-a", expectedRevision: 0,
        now: "2026-01-01T00:00:00.000Z", leaseExpiresAt: "2026-01-01T00:10:00.000Z",
      });
      assert(leased?.revision === 1 && leased.lease?.ownerId === "worker-a", "lease was not acquired");
    });

    await runCase(cases, "WFSTORE-CORE-005", async () => {
      const runId = id();
      await store.create(makeRecord(runId));
      await store.acquireLease({
        runId, ownerId: "worker-a", expectedRevision: 0,
        now: "2026-01-01T00:00:00.000Z", leaseExpiresAt: "2026-01-01T00:10:00.000Z",
      });
      const competitor = await store.acquireLease({
        runId, ownerId: "worker-b", expectedRevision: 1,
        now: "2026-01-01T00:01:00.000Z", leaseExpiresAt: "2026-01-01T00:11:00.000Z",
      });
      assert(competitor === null, "unexpired lease did not exclude competitor");
    });

    await runCase(cases, "WFSTORE-CORE-006", async () => {
      const runId = id();
      await store.create(makeRecord(runId));
      await store.acquireLease({
        runId, ownerId: "worker-a", expectedRevision: 0,
        now: "2026-01-01T00:00:00.000Z", leaseExpiresAt: "2026-01-01T00:01:00.000Z",
      });
      const takeover = await store.acquireLease({
        runId, ownerId: "worker-b", expectedRevision: 1,
        now: "2026-01-01T00:02:00.000Z", leaseExpiresAt: "2026-01-01T00:03:00.000Z",
      });
      assert(takeover?.lease?.ownerId === "worker-b" && takeover.revision === 2, "expired lease takeover failed");
      const staleOwner = await store.checkpoint({
        runId, ownerId: "worker-a", expectedRevision: 1,
        checkpoint: makeCheckpoint(), now: "2026-01-01T00:02:00.000Z",
      });
      assert(staleOwner === null, "former lease owner was not fenced");
    });

    await runCase(cases, "WFSTORE-CORE-007", async () => {
      const runId = id();
      await store.create(makeRecord(runId));
      await store.acquireLease({
        runId, ownerId: "worker-a", expectedRevision: 0,
        now: "2026-01-01T00:00:00.000Z", leaseExpiresAt: "2026-01-01T00:10:00.000Z",
      });
      const saved = await store.checkpoint({
        runId, ownerId: "worker-a", expectedRevision: 1,
        checkpoint: makeCheckpoint(), now: "2026-01-01T00:01:00.000Z",
      });
      assert(saved?.revision === 2 && saved.completedSteps[0] === "step-1", "checkpoint did not persist");
      assert((saved.outputs.result as string) === "saved", "checkpoint outputs did not persist");
    });

    await runCase(cases, "WFSTORE-CORE-008", async () => {
      const runId = id();
      await store.create(makeRecord(runId, { errorCode: "previous-error" }));
      await store.acquireLease({
        runId, ownerId: "worker-a", expectedRevision: 0,
        now: "2026-01-01T00:00:00.000Z", leaseExpiresAt: "2026-01-01T00:10:00.000Z",
      });
      const saved = await store.checkpoint({
        runId, ownerId: "worker-a", expectedRevision: 1,
        checkpoint: makeCheckpoint(), now: "2026-01-01T00:01:00.000Z",
      });
      assert(saved !== null && !("errorCode" in saved), "checkpoint did not clear omitted error");
    });

    await runCase(cases, "WFSTORE-CORE-009", async () => {
      const runId = id();
      await store.create(makeRecord(runId));
      await store.acquireLease({
        runId, ownerId: "worker-a", expectedRevision: 0,
        now: "2026-01-01T00:00:00.000Z", leaseExpiresAt: "2026-01-01T00:01:00.000Z",
      });
      const wrongOwner = await store.checkpoint({
        runId, ownerId: "worker-b", expectedRevision: 1,
        checkpoint: makeCheckpoint(), now: "2026-01-01T00:00:30.000Z",
      });
      const staleRevision = await store.checkpoint({
        runId, ownerId: "worker-a", expectedRevision: 0,
        checkpoint: makeCheckpoint(), now: "2026-01-01T00:00:30.000Z",
      });
      const expiredLease = await store.checkpoint({
        runId, ownerId: "worker-a", expectedRevision: 1,
        checkpoint: makeCheckpoint(), now: "2026-01-01T00:02:00.000Z",
      });
      assert(wrongOwner === null && staleRevision === null && expiredLease === null, "invalid checkpoint was accepted");
    });

    await runCase(cases, "WFSTORE-CORE-010", async () => {
      const runId = id();
      await store.create(makeRecord(runId));
      const peerDb = await openDatabaseAsync(databaseName);
      try {
        const peerStore = new ExpoSqliteWorkflowExecutionStore(peerDb);
        const claims = await Promise.all([
          store.acquireLease({
            runId, ownerId: "worker-a", expectedRevision: 0,
            now: "2026-01-01T00:00:00.000Z", leaseExpiresAt: "2026-01-01T00:10:00.000Z",
          }),
          peerStore.acquireLease({
            runId, ownerId: "worker-b", expectedRevision: 0,
            now: "2026-01-01T00:00:00.000Z", leaseExpiresAt: "2026-01-01T00:10:00.000Z",
          }),
        ]);
        assert(claims.filter(Boolean).length === 1, "concurrent lease claims across separate SQLite connections did not produce exactly one winner");
      } finally {
        await peerDb.closeAsync();
      }
    });

    await runCase(cases, "WFSTORE-CORE-011", async () => {
      const runId = id();
      await store.create(makeRecord(runId));
      await store.acquireLease({
        runId, ownerId: "worker-a", expectedRevision: 0,
        now: "2026-01-01T00:00:00.000Z", leaseExpiresAt: "2026-01-01T00:10:00.000Z",
      });
      const peerDb = await openDatabaseAsync(databaseName);
      try {
        const peerStore = new ExpoSqliteWorkflowExecutionStore(peerDb);
        const checkpoints = await Promise.all([
          store.checkpoint({
            runId, ownerId: "worker-a", expectedRevision: 1,
            checkpoint: makeCheckpoint({ outputs: { winner: "a" } }), now: "2026-01-01T00:01:00.000Z",
          }),
          peerStore.checkpoint({
            runId, ownerId: "worker-a", expectedRevision: 1,
            checkpoint: makeCheckpoint({ outputs: { winner: "b" } }), now: "2026-01-01T00:01:00.000Z",
          }),
        ]);
        assert(checkpoints.filter(Boolean).length === 1, "concurrent checkpoints across separate SQLite connections did not produce exactly one winner");
      } finally {
        await peerDb.closeAsync();
      }
    });

    await runCase(cases, "WFSTORE-CORE-012", async () => {
      const runId = id();
      await store.create(makeRecord(runId, { errorCode: "keep-me" }));
      await store.acquireLease({
        runId, ownerId: "worker-a", expectedRevision: 0,
        now: "2026-01-01T00:00:00.000Z", leaseExpiresAt: "2026-01-01T00:10:00.000Z",
      });
      const released = await store.releaseLease({
        runId, ownerId: "worker-a", expectedRevision: 1,
        updatedAt: "2026-01-01T00:02:00.000Z",
      });
      assert(released?.lease === null && released.status === "running", "default release changed status or retained lease");
      assert(released.errorCode === "keep-me", "default release did not preserve error");
    });

    await runCase(cases, "WFSTORE-CORE-013", async () => {
      const runId = id();
      await store.create(makeRecord(runId));
      await store.acquireLease({
        runId, ownerId: "worker-a", expectedRevision: 0,
        now: "2026-01-01T00:00:00.000Z", leaseExpiresAt: "2026-01-01T00:10:00.000Z",
      });
      const released = await store.releaseLease({
        runId, ownerId: "worker-a", expectedRevision: 1,
        status: "completed", updatedAt: "2026-01-01T00:02:00.000Z",
      });
      const reacquire = await store.acquireLease({
        runId, ownerId: "worker-b", expectedRevision: 2,
        now: "2026-01-01T00:03:00.000Z", leaseExpiresAt: "2026-01-01T00:10:00.000Z",
      });
      assert(released?.status === "completed" && reacquire === null, "terminal release allowed a new lease");
    });

    await runCase(cases, "WFSTORE-CORE-014", async () => {
      const badRevision = makeRecord(id(), { revision: 1 });
      const badLease = makeRecord(id(), { lease: { ownerId: "worker-a", expiresAt: "2026-01-01T00:10:00.000Z" } });
      await expectReject(store.create(badRevision), "invalid-initial-workflow-record");
      await expectReject(store.create(badLease), "invalid-initial-workflow-record");
    });

    const durableRunId = id();
    await runCase(cases, "WFSTORE-DURABLE-001", async () => {
      await store.create(makeRecord(durableRunId, { outputs: { durable: true } }));
      await db?.closeAsync();
      db = await openDatabaseAsync(databaseName);
      store = new ExpoSqliteWorkflowExecutionStore(db);
      const saved = await store.get(durableRunId);
      assert(saved?.outputs.durable === true, "record did not survive database close/reopen");
    });

    await runCase(cases, "WFSTORE-MIGRATION-001", async () => {
      await ensureWorkflowExecutionSchema(db as SQLiteDatabase);
      await ensureWorkflowExecutionSchema(db as SQLiteDatabase);
      const saved = await store.get(durableRunId);
      assert(saved?.outputs.durable === true, "repeated schema initialization lost existing records");
    });
  } finally {
    await db?.closeAsync();
  }

  const passed = cases.filter((item) => item.status === "passed").length;
  return { databaseName, passed, failed: cases.length - passed, cases };
}

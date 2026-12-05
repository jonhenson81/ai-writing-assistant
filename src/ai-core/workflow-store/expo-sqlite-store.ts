import type { SQLiteDatabase } from "expo-sqlite";
import type {
  WorkflowExecutionCheckpoint,
  WorkflowExecutionRecord,
  WorkflowExecutionStatus,
  WorkflowExecutionStore,
} from "./contract";

type WorkflowExecutionRow = {
  schema_version: number;
  run_id: string;
  workflow_id: string;
  workflow_version: string;
  workflow_definition_json: string;
  inputs_json: string;
  outputs_json: string;
  completed_steps_json: string;
  current_step_id: string | null;
  attempts_by_step_json: string;
  status: WorkflowExecutionStatus;
  created_at: string;
  updated_at: string;
  revision: number;
  lease_owner_id: string | null;
  lease_expires_at: string | null;
  error_code: string | null;
};

type ExclusiveCallback = Parameters<SQLiteDatabase["withExclusiveTransactionAsync"]>[0];
type ExclusiveTransaction = Parameters<ExclusiveCallback>[0];

const SELECT_COLUMNS = `
  schema_version, run_id, workflow_id, workflow_version,
  workflow_definition_json, inputs_json, outputs_json,
  completed_steps_json, current_step_id, attempts_by_step_json,
  status, created_at, updated_at, revision,
  lease_owner_id, lease_expires_at, error_code
`;

const STATUS_VALUES = new Set<WorkflowExecutionStatus>([
  "running",
  "completed",
  "failed",
  "cancelled",
  "timed-out",
]);

function encode(value: unknown): string {
  const json = JSON.stringify(value);
  if (json === undefined) throw new Error("workflow-record-value-is-not-json-serializable");
  return json;
}

function decode<T>(value: string): T {
  return JSON.parse(value) as T;
}

function fromRow(row: WorkflowExecutionRow): WorkflowExecutionRecord {
  return {
    schemaVersion: 1,
    runId: row.run_id,
    workflowId: row.workflow_id,
    workflowVersion: row.workflow_version,
    workflowDefinition: decode(row.workflow_definition_json),
    inputs: decode(row.inputs_json),
    outputs: decode(row.outputs_json),
    completedSteps: decode(row.completed_steps_json),
    ...(row.current_step_id !== null ? { currentStepId: row.current_step_id } : {}),
    attemptsByStep: decode(row.attempts_by_step_json),
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    revision: row.revision,
    lease:
      row.lease_owner_id !== null && row.lease_expires_at !== null
        ? { ownerId: row.lease_owner_id, expiresAt: row.lease_expires_at }
        : null,
    ...(row.error_code !== null ? { errorCode: row.error_code } : {}),
  };
}

function isUniqueConstraintError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /UNIQUE constraint failed|SQLITE_CONSTRAINT_(PRIMARYKEY|UNIQUE)/i.test(message);
}

function isDatabaseBusyError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /SQLITE_BUSY|database is locked|database table is locked/i.test(message);
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/**
 * Additive schema initializer. This is deliberately not called by App.tsx:
 * the prototype does not alter the installed app's database until separately approved.
 */
export async function ensureWorkflowExecutionSchema(db: SQLiteDatabase): Promise<void> {
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS workflow_executions (
      run_id TEXT PRIMARY KEY NOT NULL,
      schema_version INTEGER NOT NULL CHECK (schema_version = 1),
      workflow_id TEXT NOT NULL,
      workflow_version TEXT NOT NULL,
      workflow_definition_json TEXT NOT NULL,
      inputs_json TEXT NOT NULL,
      outputs_json TEXT NOT NULL,
      completed_steps_json TEXT NOT NULL,
      current_step_id TEXT,
      attempts_by_step_json TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed', 'cancelled', 'timed-out')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      revision INTEGER NOT NULL CHECK (revision >= 0),
      lease_owner_id TEXT,
      lease_expires_at TEXT,
      error_code TEXT,
      CHECK (
        (lease_owner_id IS NULL AND lease_expires_at IS NULL)
        OR (lease_owner_id IS NOT NULL AND lease_expires_at IS NOT NULL)
      )
    );
    CREATE INDEX IF NOT EXISTS idx_workflow_executions_status_lease
      ON workflow_executions(status, lease_expires_at);
  `);
}

export class ExpoSqliteWorkflowExecutionStore implements WorkflowExecutionStore {
  constructor(private readonly db: SQLiteDatabase) {}

  async create(record: WorkflowExecutionRecord): Promise<void> {
    if (record.revision !== 0 || record.lease !== null) {
      throw new Error("invalid-initial-workflow-record");
    }
    if (record.schemaVersion !== 1 || !STATUS_VALUES.has(record.status)) {
      throw new Error("invalid-initial-workflow-record");
    }

    try {
      await this.db.runAsync(
        `INSERT INTO workflow_executions (
          run_id, schema_version, workflow_id, workflow_version,
          workflow_definition_json, inputs_json, outputs_json,
          completed_steps_json, current_step_id, attempts_by_step_json,
          status, created_at, updated_at, revision,
          lease_owner_id, lease_expires_at, error_code
        ) VALUES (
          $runId, $schemaVersion, $workflowId, $workflowVersion,
          $workflowDefinition, $inputs, $outputs,
          $completedSteps, $currentStepId, $attemptsByStep,
          $status, $createdAt, $updatedAt, $revision,
          NULL, NULL, $errorCode
        )`,
        {
          $runId: record.runId,
          $schemaVersion: record.schemaVersion,
          $workflowId: record.workflowId,
          $workflowVersion: record.workflowVersion,
          $workflowDefinition: encode(record.workflowDefinition),
          $inputs: encode(record.inputs),
          $outputs: encode(record.outputs),
          $completedSteps: encode(record.completedSteps),
          $currentStepId: record.currentStepId ?? null,
          $attemptsByStep: encode(record.attemptsByStep),
          $status: record.status,
          $createdAt: record.createdAt,
          $updatedAt: record.updatedAt,
          $revision: record.revision,
          $errorCode: record.errorCode ?? null,
        },
      );
    } catch (error) {
      if (isUniqueConstraintError(error)) throw new Error("workflow-run-already-exists");
      throw error;
    }
  }

  async get(runId: string): Promise<WorkflowExecutionRecord | null> {
    const row = await this.db.getFirstAsync<WorkflowExecutionRow>(
      `SELECT ${SELECT_COLUMNS} FROM workflow_executions WHERE run_id = ?`,
      runId,
    );
    return row ? fromRow(row) : null;
  }

  async acquireLease(input: {
    runId: string;
    ownerId: string;
    expectedRevision: number;
    now: string;
    leaseExpiresAt: string;
  }): Promise<WorkflowExecutionRecord | null> {
    return this.mutateAtomically(async (txn) => {
      const result = await txn.runAsync(
        `UPDATE workflow_executions
         SET lease_owner_id = $ownerId,
             lease_expires_at = $leaseExpiresAt,
             updated_at = $now,
             revision = revision + 1
         WHERE run_id = $runId
           AND revision = $expectedRevision
           AND status = 'running'
           AND (lease_owner_id IS NULL OR lease_expires_at <= $now)`,
        {
          $ownerId: input.ownerId,
          $leaseExpiresAt: input.leaseExpiresAt,
          $now: input.now,
          $runId: input.runId,
          $expectedRevision: input.expectedRevision,
        },
      );
      return result.changes === 1 ? this.readWithinTransaction(txn, input.runId) : null;
    });
  }

  async checkpoint(input: {
    runId: string;
    ownerId: string;
    expectedRevision: number;
    checkpoint: WorkflowExecutionCheckpoint;
    now: string;
  }): Promise<WorkflowExecutionRecord | null> {
    if (input.checkpoint.status && !STATUS_VALUES.has(input.checkpoint.status)) {
      throw new Error("invalid-workflow-execution-status");
    }
    return this.mutateAtomically(async (txn) => {
      const result = await txn.runAsync(
        `UPDATE workflow_executions
         SET outputs_json = $outputs,
             completed_steps_json = $completedSteps,
             current_step_id = $currentStepId,
             attempts_by_step_json = $attemptsByStep,
             status = COALESCE($status, status),
             error_code = $errorCode,
             updated_at = $updatedAt,
             revision = revision + 1,
             lease_expires_at = $leaseExpiresAt
         WHERE run_id = $runId
           AND revision = $expectedRevision
           AND status = 'running'
           AND lease_owner_id = $ownerId
           AND lease_expires_at > $now`,
        {
          $outputs: encode(input.checkpoint.outputs),
          $completedSteps: encode(input.checkpoint.completedSteps),
          $currentStepId: input.checkpoint.currentStepId || null,
          $attemptsByStep: encode(input.checkpoint.attemptsByStep),
          $status: input.checkpoint.status ?? null,
          $errorCode: input.checkpoint.errorCode || null,
          $updatedAt: input.checkpoint.updatedAt,
          $leaseExpiresAt: input.checkpoint.leaseExpiresAt,
          $runId: input.runId,
          $expectedRevision: input.expectedRevision,
          $ownerId: input.ownerId,
          $now: input.now,
        },
      );
      return result.changes === 1 ? this.readWithinTransaction(txn, input.runId) : null;
    });
  }

  async releaseLease(input: {
    runId: string;
    ownerId: string;
    expectedRevision: number;
    status?: WorkflowExecutionStatus;
    updatedAt: string;
    errorCode?: string;
  }): Promise<WorkflowExecutionRecord | null> {
    if (input.status && !STATUS_VALUES.has(input.status)) {
      throw new Error("invalid-workflow-execution-status");
    }
    return this.mutateAtomically(async (txn) => {
      const result = await txn.runAsync(
        `UPDATE workflow_executions
         SET status = COALESCE($status, status),
             error_code = COALESCE($errorCode, error_code),
             updated_at = $updatedAt,
             revision = revision + 1,
             lease_owner_id = NULL,
             lease_expires_at = NULL
         WHERE run_id = $runId
           AND revision = $expectedRevision
           AND lease_owner_id = $ownerId`,
        {
          $status: input.status ?? null,
          $errorCode: input.errorCode || null,
          $updatedAt: input.updatedAt,
          $runId: input.runId,
          $expectedRevision: input.expectedRevision,
          $ownerId: input.ownerId,
        },
      );
      return result.changes === 1 ? this.readWithinTransaction(txn, input.runId) : null;
    });
  }

  private async readWithinTransaction(
    txn: ExclusiveTransaction,
    runId: string,
  ): Promise<WorkflowExecutionRecord> {
    const row = await txn.getFirstAsync<WorkflowExecutionRow>(
      `SELECT ${SELECT_COLUMNS} FROM workflow_executions WHERE run_id = ?`,
      runId,
    );
    if (!row) throw new Error("workflow-execution-record-missing-after-update");
    return fromRow(row);
  }

  private async mutateAtomically(
    operation: (txn: ExclusiveTransaction) => Promise<WorkflowExecutionRecord | null>,
  ): Promise<WorkflowExecutionRecord | null> {
    const maxAttempts = 4;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      let result: WorkflowExecutionRecord | null = null;
      try {
        await this.db.withExclusiveTransactionAsync(async (txn) => {
          result = await operation(txn);
        });
        return result;
      } catch (error) {
        result = null;
        if (!isDatabaseBusyError(error) || attempt === maxAttempts - 1) throw error;
        await delay(10 * (2 ** attempt));
      }
    }
    return null;
  }
}

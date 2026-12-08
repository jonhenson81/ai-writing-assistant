/**
 * Host-local mirror of CoreAI's WorkflowExecutionStore contract.
 * Source: jonhenson81/CoreAI@cac1f9414e8862ed72167f531cfce149d958e490
 * Keep these shapes aligned with packages/workflow-orchestrator/src/execution-store.ts.
 */

export type WorkflowExecutionStatus =
  | "running"
  | "completed"
  | "failed"
  | "cancelled"
  | "timed-out";

export interface WorkflowExecutionLease {
  ownerId: string;
  expiresAt: string;
}

export interface WorkflowExecutionRecord {
  schemaVersion: 1;
  runId: string;
  workflowId: string;
  workflowVersion: string;
  workflowDefinition: Record<string, unknown>;
  inputs: Record<string, unknown>;
  outputs: Record<string, unknown>;
  completedSteps: string[];
  currentStepId?: string;
  attemptsByStep: Record<string, number>;
  status: WorkflowExecutionStatus;
  createdAt: string;
  updatedAt: string;
  revision: number;
  lease: WorkflowExecutionLease | null;
  errorCode?: string;
}

export interface WorkflowExecutionCheckpoint {
  outputs: Record<string, unknown>;
  completedSteps: string[];
  currentStepId?: string;
  attemptsByStep: Record<string, number>;
  status?: WorkflowExecutionStatus;
  errorCode?: string;
  updatedAt: string;
  leaseExpiresAt: string;
}

export interface WorkflowExecutionStore {
  create(record: WorkflowExecutionRecord): Promise<void>;
  get(runId: string): Promise<WorkflowExecutionRecord | null>;
  acquireLease(input: {
    runId: string;
    ownerId: string;
    expectedRevision: number;
    now: string;
    leaseExpiresAt: string;
  }): Promise<WorkflowExecutionRecord | null>;
  checkpoint(input: {
    runId: string;
    ownerId: string;
    expectedRevision: number;
    checkpoint: WorkflowExecutionCheckpoint;
    now: string;
  }): Promise<WorkflowExecutionRecord | null>;
  releaseLease(input: {
    runId: string;
    ownerId: string;
    expectedRevision: number;
    status?: WorkflowExecutionStatus;
    updatedAt: string;
    errorCode?: string;
  }): Promise<WorkflowExecutionRecord | null>;
}

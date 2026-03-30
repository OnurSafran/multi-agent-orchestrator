# **UI & Interface Specification**

## **1. Philosophy: UI as an Observer (Thin Client)**

The UI is a **window into the State Machine**. It does not hold business logic or manage agent sequences.

- **Reactive State:** The UI renders based purely on the `FSM_STATE_CHANGED` event.
- **Decoupled Architecture (Graceful Disconnects):** If the WebSocket dies or the UI disconnects, the backend FSM continues. The FSM state is safely persisted in the DB. The user simply refreshes, and `ATTACH_RUN` resumes the exact view.

## **2. UI Components & Requirements**

For detailed visual requirements, layout panes, and HITL UI behavior, see the [User Interface Specification](user-interface.md).

### **Communication Strategy**

The UI relies on Socket.IO for real-time updates of the FSM state and Audit Log.

## **3. Communication Contract (WebSocket)**

The UI relies on Socket.IO for real-time updates.

### **Client -> Server Events**

| Event              | Payload Example                                                           | Description                                                    |
| :----------------- | :------------------------------------------------------------------------ | :------------------------------------------------------------- |
| `JOIN_DASHBOARD`   | {}                                                                        | Join global room.                                              |
| `ATTACH_RUN`       | { runId: string }                                                         | Joins the room. Triggers state, log, and workspace sync.       |
| `START_RUN`        | { prompt, projectName, gitRepo? }                                         | Initializes run. Broadcasts to dashboard.                      |
| `USER_APPROVED`    | { runId, attemptId, data: { choice: 0, tweak: 'Add dark mode' } }         | Approves a HITL checkpoint. Payload varies by step.            |
| `USER_REJECTED`    | { runId, attemptId }                                                      | Rejects a HITL checkpoint.                                     |
| `USER_REVISED`     | { runId, attemptId, data: { tweak: string } }                             | Rejects the current output but provides specific text guidance to refine the generation. |
| `ROLLBACK_TO_STEP` | { runId, attemptId, stepId: string }                                      | Triggers a granular FSM restore and aggressive Git cleanup (`git reset --hard && git clean -fd`). |
| `CANCEL_RUN`       | { runId, attemptId }                                                      | Halts FSM execution, performs aggressive Git cleanup, and marks state as cancelled. |
| `RETRY_RUN`        | { runId: string }                                                         | Restarts a failed/cancelled run from the last stable snapshot after performing a Git hard reset. |

### **Server -> Client Events**

| Event               | Payload Example                                | Description                                   |
| :------------------ | :--------------------------------------------- | :-------------------------------------------- |
| `RUNS_UPDATED`      | { id, status, currentStep }                    | Emitted globally on run changes.              |
| `FSM_STATE_CHANGED` | { state: 'fixer', context: {...} }             | Emitted on every node transition.             |
| `WORKSPACE_SYNC`    | { runId, files: string[] }                     | Sent on attach/updates to sync the file tree. Also used by the Time Travel feature to sync historical directory structures based on `git ls-tree`. |
| `AUDIT_LOG_ENTRY`   | { type: 'info', actionSummary: 'Fixer patching...' } | Real-time update for Action Feed.             |
| `TERMINAL_OUTPUT`   | { stdout: string, stderr: string, exitCode: number } | Piped logs from the sandbox.                  |
| `HITL_REQUIRED`     | { type: 'PM_APPROVAL', stories: [...] }        | Triggers the required UI modal.               |

## **4. UI Interaction Safety & Error Visibility**

### **Race Condition UI Guard**

- **State Lock:** While the FSM is transitioning or rolling back, the UI disables all action buttons to prevent conflicting user inputs.

### **Error Visibility**

- **Agent Errors:** Displayed as "Critical Failures" dynamically within the Action Feed.
- **System Errors:** (e.g., DB loss, Git conflict) are shown as a global "App Lock" overlay with manual recovery instructions, preventing further interaction until resolved.

## **5. Technical Implementation Details**

This section provides the low-level WebSocket event contract used by the Orchestrator backend (`src/server.ts`) to communicate with the React frontend via Socket.IO.

### **Detailed Client -> Server Events**

| Event                        | Payload                                                     | Description                                                                                             |
| ---------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `JOIN_DASHBOARD`             | `{}`                                                        | Join the global `dashboard` room to receive `RUNS_UPDATED` events.                                      |
| `LEAVE_DASHBOARD`            | `{}`                                                        | Leave the global `dashboard` room.                                                                      |
| `ATTACH_RUN`                 | `{ runId: string }`                                         | Joins a specific `runId` room. Triggers `FSM_STATE_CHANGED`, `AUDIT_LOG_HISTORY`, and `WORKSPACE_SYNC`. |
| `DETACH_RUN`                 | `{ runId: string }`                                         | Leaves the `runId` room. The workflow continues executing server-side.                                  |
| `START_RUN`                  | `{ prompt: string, projectName: string, gitRepo?: string }` | Initializes a new run, captures the initial `base_commit_hash`, and broadcasts `RUNS_UPDATED`. |
| `CANCEL_RUN`                 | `{ runId: string, attemptId: string }`                      | Stops the active FSM actor, executes aggressive Git cleanup (`git reset --hard && git clean -fd`), and transitions to `cancelled` state. |
| `RETRY_RUN`                  | `{ runId: string }`                                         | Resets a failed/cancelled run, performs a hard reset/clean, and restarts it from the latest snapshot. |
| `DELETE_RUN`                 | `{ runId: string }`                                         | Stops the actor, deletes DB records, executes `git reset --hard` && `git clean -fd` to wipe orphaned files, and deletes the `agent-feature/<runId>` branch. |
| `USER_APPROVED`              | `{ runId, attemptId, ...data }`                             | Approves a HITL checkpoint.                                                                             |
| `USER_REJECTED`              | `{ runId, attemptId }`                                      | Rejects a HITL checkpoint.                                                                              |
| `USER_REVISED`               | `{ runId, attemptId, data: { tweak: string } }`             | Rejects the current output but provides specific text guidance to refine the generation (e.g., used for PM story tweaks or Architect migration revisions). |
| `USER_INTERVENTION_PROVIDED` | `{ runId, attemptId, guidance?: string }`                   | Provides guidance when the Fixer loop fails. Maps back to FSM as recovery.                              |
| `GET_AUDIT_LOGS`             | `{ runId: string }`                                         | Requests full audit log history (replies via `AUDIT_LOG_HISTORY`).                                      |
| `ROLLBACK_TO_STEP`           | `{ runId, attemptId, stepId: string }`                      | Triggers a granular FSM restore and aggressive Git cleanup (`git reset --hard && git clean -fd`). |

### **Detailed Server -> Client Events**

#### Dashboard Lifecycle

| Event          | Payload                            | Description                                                        |
| -------------- | ---------------------------------- | ------------------------------------------------------------------ |
| `RUNS_UPDATED` | `{ id, status, currentStep, ... }` | Emitted to `dashboard` room when any run's status or step changes. |
| `RUN_DELETED`  | `{ runId }`                        | Emitted to dashboard room when a specific run and its associated branch are deleted.             |

#### Project/Run State

| Event               | Payload                                  | Description                                                   |
| ------------------- | ---------------------------------------- | ------------------------------------------------------------- |
| `FSM_STATE_CHANGED` | `{ state: string, context: RunContext }` | Emitted on every state transition (to specific `runId` room). |
| `WORKSPACE_CREATED` | `{ runId, workspacePath }`               | Emitted when the run is initialized.                          |
| `WORKSPACE_SYNC`    | `{ runId, files: string[] }`             | Sent on `ATTACH_RUN` to sync the current workspace file list. Also used by the Time Travel feature to sync historical directory structures based on `git ls-tree`. |
| `WORKFLOW_COMPLETE` | `{ workspacePath }`                      | Emitted when FSM reaches `done`.                              |
| `ERROR`             | `{ message: string }`                    | Emitted on unhandled exceptions or validation failures.       |

#### Agent Activity

| Event               | Payload                                     | Description                                                                                                    |
| ------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `SERVER_LOG`        | `string`                                    | General informational log messages.                                                                            |
| `AUDIT_LOG_ENTRY`   | `{ stepId, agentRole, actionSummary, artifactsModified, ... }` | Real-time update for the Audit Trail feed.                                                                     |
| `AUDIT_LOG_HISTORY` | `{ runId, history: AuditLogEntry[] }`               | Full history replay (emitted on `ATTACH_RUN` or `GET_AUDIT_LOGS`).                                             |
| `FILE_CHANGED`      | `{ filepath: string }`                      | Emitted when an agent updates a file. The UI client fetches the diff lazily via REST. The backend serves this diff using the strict formula `git diff <base_commit_hash>..<latest_commit_hash>` to ensure the UI only renders finalized, atomic states and avoids mid-generation flicker. |
| `TERMINAL_OUTPUT`   | `{ agent: string, exitCode: number, stdout: string, stderr: string }` | Structured JSON logs piped from the Docker sandbox. For CI/CD execution, this mirrors the high-density payload: `{"agent": "ci_cd_executor", "exit_code": number, "status": string, "stdout": string, "stderr": string}`. |

#### Human-in-the-Loop (HITL) Details

| Event           | Payload                     | Description                            |
| --------------- | --------------------------- | -------------------------------------- |
| `HITL_REQUIRED` | `{ type: string, ...data }` | Triggers an approval UI on the client. |

**HITL Types & Payloads**:

- `PM_APPROVAL`: `{ stories: string[] }`
- `ARCHITECT_APPROVAL`: `{ architectOutput: object }`
- `MIGRATION_APPROVAL`: `{ migrationPlan: string }`
- `USER_INTERVENTION`: `{ message: string }`

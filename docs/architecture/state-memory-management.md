# **Persistence, Memory & Transactions**

## **1. Transactional Integrity & The "Shadow Workspace"**

Every run is treated as an isolated transaction.

- **Start:** Check out a new feature branch (`agent-feature/<run-id>`), capture the initial state as `base_commit_hash`, and init the DB Run record.
- **Isolated Execution:** Developer, Tester, and Fixer exclusively push to the feature branch. The main branch is untouched.
- **Checkpoint:** On HITL approval, create a `RunSnapshot` (DB) and a Git Tag (Code).
- **Commit:** Orchestrator merges feature branch into main automatically upon receiving a success signal from the CI/CD Executor.
- **Abort:** Execute `git reset --hard && git clean -fd` to wipe orphaned files, delete the feature branch, and mark the Run as cancelled (if manually aborted) or failed (system error).

## **2. Detailed SDLC Memory Actions**

Each step has strict rules on what it reads, how it mutates the **JSONB Run Context**, and how it interacts with Git.

- **PM:** Mutates `pm_options` array in Run Context. (Snapshot taken on approval).
- **Architect:** Writes `architecture_plan` JSON to Run Context. (Snapshot & Git Tag taken).
- **Developer:** Writes initial codebase -> **Commits to Git**. Captures the initial state as `base_commit_hash` upon branch creation, then updates `latest_commit_hash` in the Run Context after the initial commit.
- **Reviewer:** Writes `review_issues` JSON array to context based on static code analysis.
- **Tester (Author):** Reads architecture plan and selected story to **author test files** via LLM. Operates on the host environment to write the test code to the feature branch and commit it.
- **CI/CD Executor:** Mutates dependency status and executes tests in the Sandbox. If setup, testing, or deployment fails, it wraps the results in the unified JSON payload and writes them to `ci_cd_logs` in the Run Context before routing to the Fixer.
- **Fixer:** Patches files -> **Commits to Git**. Strictly overwrites `latest_commit_hash` on every subsequent patch and clears old errors based on `review_issues` or `ci_cd_logs`.

## **3. Transactional Rollbacks (The "Undo" Engine)**

The system provides granular "Undo" to stable checkpoints.

### **3.1 The Snapshot Mechanism**

When a step is "Approved" (PM or Architect):

1. **Git Tag:** `git tag -a run-<id>-<step_name> -m "Checkpoint"`
2. **Snapshot:** Insert into `RunSnapshot` table (copy of current JSON context).

### **3.2 Executing a Rollback**

When a user triggers `ROLLBACK_TO_STEP(targetStep)`:

1.  **Lock State:** FSM transitions to `restoring_rollback`.
2.  **Terminate Sandbox:** The orchestrator identifies any active `attemptId` containers and sends a `SIGKILL` to prevent "Zombie" background writes during the reset.
3.  **Code Reset:** `git reset --hard run-<id>-<targetStep_name>` && `git clean -fd`. (Wipes all downstream and untracked files).
4.  **State Restore:** Replace `active_run.context` with `snapshot.context`.
5.  **Resume:** Transition FSM back to the exact state recorded in the restored `snapshot.context` (e.g., `awaiting_architect_approval`).

### **3.3 The "Time Travel" FSM Debugger**

The UI utilizes a timeline slider to browse history _without_ triggering destructive rollbacks.

- As the user scrubs the timeline, the UI fetches historical `RunSnapshot` data and views the Workspace Explorer at previous points in time.
- **Read-Only Constraint:** This is a read-only operation. The backend MUST NOT execute `git checkout`, as doing so would physically overwrite the active sandbox workspace. Instead, it must serve historical file structures via `git ls-tree -r <tag>` and file contents via `git show <tag>:<filepath>`.
- **Diffing Math:** To render a diff, the system needs two reference points from the Run Context: the `latest_commit_hash` (the finalized "After" state) and the `base_commit_hash` (the "Before" state). The UI diff formula is strictly: `git diff <base_commit_hash>..<latest_commit_hash>`. If the physical working directory has uncommitted files mid-generation, the API must ignore them and only serve what has been officially committed by an agent.

## **4. Reliability Guardrails & Race Conditions**

### **4.1 Race Condition Protection (Granular Sequence IDs)**

The "Stale Data" problem occurs if a user rolls back to Step 1 while an agent (from Step 2) is still actively generating code in the background.

- **UUID Assignment:** Every state transition generates a unique `attemptId` (UUID).
- **Context Verification:** Every agent response or webhook callback must include the `attemptId` that triggered it.
- **Drop Policy:** The backend controller instantly drops any incoming payload where the `attemptId` does not match the active `attemptId` in the database. This prevents "Ghost" code from appearing after a rollback.

### **4.2 Resilience Measures**

- **Git Integrity:** Before any step, the Orchestrator runs a **"Sanity Check"** on the Git repo (checks for detached heads or uncommitted changes).
- **Database Fallbacks:** Non-critical writes (like Audit Logs) are wrapped in try/catch buffers to ensure a DB lag doesn't crash the generation engine.
- **Iteration Limits:** The Fixer loop has a `max_retries` counter (default: 3). If exceeded, the FSM pauses in `AWAITING_USER_INTERVENTION`.

## **5. Technical Implementation Details**

This section describes the mechanical interaction between Git and the database that enables atomic rollbacks.

### **5.1 Transaction Isolation & The "Shadow Workspace"**

Rolling back an AI's action requires undoing what the AI "learned" during that step. To achieve this, the Orchestration Engine treats every feature execution as a lightweight transaction:

- **Git Branching**: The system checks out a new feature branch (`agent-feature/<run-id>`) upon initiation.
- **Commit Isolation**: The Developer and Fixer agents exclusively push to this branch, leaving the main branch pristine until final deployment.
- **Checkpoint Tags**: At every major agent action (e.g., Architect Approved), the engine automatically creates a Git tag using the hyphenated format `run-<id>-<step_name>` (e.g., `run123-architect-approved`) and saves a corresponding database snapshot.

### **5.2 The Rollback Lifecycle**

When a user triggers a rollback to a specific checkpoint, the system synchronizes both "Tiers of Truth":

1.  **Sandbox Termination**: Force-kills any running Docker containers associated with the current `attemptId` to prevent file-lock collisions during Git operations.
2.  **Git Reset (Code)**: Executes an aggressive reset to the associated Git tag (`git reset --hard <tag> && git clean -fd`), instantly wiping all downstream and untracked orphaned files.
3.  **Context Restore (State)**: Fetches the historical JSON snapshot and overwrites the active Run record.
4.  **AttemptId Invalidation**: The current UUID `attemptId` is regenerated, ensuring any stray background callbacks pre-rollback are dropped by the active Run controller.

### **5.3 Shadow Workspace Integrity**

Tying the UI's diff and file requests to the formula `git diff <base_commit_hash>..<latest_commit_hash>` guarantees that the user only sees complete, atomic changes. While an agent is actively patching files, the physical workspace may be in an unstable state; the UI must fall back to the last stable Git state to maintain integrity.

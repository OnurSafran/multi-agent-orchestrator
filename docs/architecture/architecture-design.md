# **System Architecture & Design**

## **1. Introduction**

The Multi-Agent Orchestrator is a deterministic engine for automating the end-to-end Software Development Life Cycle (SDLC). It rejects the open-ended "Autonomous Chat" or "God Agent" model in favor of a **Finite State Machine (FSM)**.  
The system operates on a lightweight, transactional architecture utilizing the **Three Tiers of Truth**:

1. **Physical Workspace (Code Truth):** Local Git Repository. Isolated feature branches (`agent-feature/<runId>`) are the only place code exists. The Developer, Tester, and Fixer agents ("Host-Level Actors") exclusively push to these branches. Diffs and files are **never** stored in the database. The physical workspace is for active execution; historical views must bypass the working directory.
2. **Run Context (State Truth):** A serialized JSON object in the database representing the "Live Memory" of a run. It contains agent outputs (plans, stories) and the `base_commit_hash` and `latest_commit_hash` used for standardized diffing.
3. **Audit Log (Historical Truth):** A human-readable relational trail of events, decisions, and system results.

## **2. The Orchestrator (State Machine)**

We enforce deterministic control flow via the FSM. Transitions only occur via defined events.

- **Wait States (HITL):** Before transitioning between major phases, the FSM enters an `awaiting_*` state to suspend execution. It does not "block" the server threads; it persists state and waits for a `USER_APPROVED` event.
- **The Greenfield Split:** Code creation is strictly split. The Developer agent runs **exactly once** per feature. If code fails review or testing, the system transitions to the Fixer. The Developer is never re-invoked for patching.
- **Repository Analyzer (TODO):** For existing codebases, an optional "Git Attachment" phase intercepts the flow before Step 1 to ingest the current tech stack and schema into `ProjectMemory`.

### **State Machine Diagram**

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> repository_analyzer : START_RUN (with gitRepo)
    idle --> pm : START_RUN (Greenfield)
    
    repository_analyzer --> pm : ANALYSIS_DONE

    pm --> awaiting_pm_approval : PM_DONE
    awaiting_pm_approval --> architect : USER_APPROVED
    awaiting_pm_approval --> pm : USER_REJECTED
    awaiting_pm_approval --> pm : USER_REVISED

    architect --> awaiting_architect_approval : ARCHITECT_DONE
    architect --> awaiting_migration_approval : CONFLICT_DETECTED

    awaiting_migration_approval --> architect : USER_REVISED
    awaiting_migration_approval --> architect : USER_APPROVED

    awaiting_architect_approval --> developer : USER_APPROVED
    awaiting_architect_approval --> architect : USER_REJECTED

    developer --> reviewer : DEVELOPER_DONE
    
    reviewer --> tester : REVIEW_PASS
    reviewer --> ci_cd_executor : REVIEW_PASS (Retry Loop)
    reviewer --> fixer : REVIEW_FAIL

    tester --> ci_cd_executor : TEST_AUTHORED

    ci_cd_executor --> done : EXECUTION_SUCCESS
    ci_cd_executor --> fixer : EXECUTION_FAIL

    fixer --> reviewer : RETRY (within limits)
    fixer --> awaiting_user_intervention : MAX_RETRIES_EXCEEDED

    awaiting_user_intervention --> fixer : USER_INTERVENTION_PROVIDED

    done --> [*]

    state "Global Events" as global {
        [*] --> restoring_rollback : ROLLBACK_TO_STEP
        restoring_rollback --> [*] : SUCCESS (Resumes Saved State)
        [*] --> cancelled : CANCEL_RUN
        [*] --> failed : [Internal Error]
        cancelled --> restoring_rollback : RETRY_RUN
        failed --> restoring_rollback : RETRY_RUN
    }
```

## **3. Data Model (Relational Persistence)**

| Model             | Purpose                                     | Key Concept                                                                                                                                          |
| :---------------- | :------------------------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Run**           | Top-level execution session and FSM Context | Stores a single context column (**JSONB**). Tracks transient variables, iteration counters, PM options, and Architect plans for the current feature. |
| **RunSnapshot**   | Checkpoints for Rollback & Time Travel      | Static copies of the Run JSON mapped to specific Git tags. Created at major milestones (e.g., PM Approved).                                          |
| **ProjectMemory** | Long-term cross-run constraints             | Persistent SQLite tracking of overarching tech_stack (e.g., React, Node v20) and global_rules.                                                       |
| **AuditLog**      | Lightweight action history                  | User-facing trail of agent actions. Uses `actionSummary` to keep logs concise (e.g., "Developer finished tasks A, B").                                |

## **4. Execution & Sandboxing**

The CI/CD Executor agent operates in a "Dirty Environment" and must be strictly isolated.

### **4.1 Isolation via Docker**

- **Ephemeral Nodes:** Every test run spawns a new container.
- **Shadow Mounting:** The feature branch directory is mounted. The container has **no access** to the parent .git directory or the database.
- **Auto-Destruction:** Containers are killed immediately after the process exits.

### **4.2 Resource Enforcements & Timeout Envelopes**

AI generation can inadvertently produce infinite loops or destructive system calls.

- **Agent Generation Timeout:** 120s timeout for LLM inferences.
- **Sandbox Execution Timeout:** 300s timeout (for environment setup and tests). A timeout is treated as a `EXECUTION_FAIL`, piping "Execution Timeout" into the context for the Fixer.
- **Network Constraints:** Test environments can be configured to run entirely offline (`--network none`).

### **4.3 Ephemeral Preview Deployments**

During the CI/CD execution phase, the system integrates Ephemeral Previews (the "Vercel Pattern").

- The container is deployed to a temporary port or tunnel (e.g., ngrok).
- The CI/CD Executor automatically broadcasts the live URL to the Audit Log. The pipeline immediately proceeds to finalize the Git merge if all tests pass; it does not pause for manual approval.

### **4.4 Sandboxed Artifact Extraction**

The orchestrator does not trust the sandbox.

- **I/O Piping:** Only stdout and stderr are returned to the Run Context. These must be wrapped in the unified high-density JSON payload: `{"agent": "ci_cd_executor", "exit_code": 0, "status": "pass", "stdout": "...", "stderr": "..."}`. This ensures the Fixer always receives high-density data.
- **Strict One-Way Boundary:** No files are moved from the sandbox back to the host. The sandbox strictly streams stdout/stderr as JSON to the Run Context. The Fixer (a Host-Level Actor) operates securely on the host environment, reading these JSON logs to author and commit patches directly to the Git repository.

## **5. Technical Implementation Details**

This section defines the structural contracts and security measures that ensure system resilience and isolation.

### **5.1 Programmatic Feedback Contracts**

Autonomous repair relies entirely on the quality of feedback.

- **JSON Guarantees**: Raw text "chats" between agents are strictly forbidden. All inter-agent communication flows through the FSM Run Context as validated JSON.
- **Actionable Cues**: Agents like the Reviewer and Tester must output highly specific fault objects (e.g., specifying file paths, line numbers, and exact error messages). Vague outputs immediately fail Zod validation before they can pollute the FSM context.

### **5.2 Sandboxing & Execution Security**

The Orchestrator relies on deterministic isolation to ensure that AI-generated scripts cannot compromise the host system.

- **Ephemeral Sandbox Nodes**: The CI/CD Executor agent executes its validation scripts exclusively inside ephemeral, lightweight Docker containers (e.g., Node.js or Python images dictated by the Architect's tech stack).
- **Shadow Workspace Mounting**: The container mounts the specific isolated Git feature branch (`agent-feature/<run-id>`) as its working directory.
- **Resource Enforcements**: All containerized commands are wrapped in strict time-to-live (TTL) envelopes. If a test suite hangs, the orchestrator forcefully kills the container and reports a "Timeout Failure" to the FSM Context.
- **Network Constraints**: Test environments can be configured to run entirely offline (`--network none`). This ensures generated code cannot make rogue outbound network calls during verification.
- **Host-Level Agents**: Agents like the Developer, Fixer, and Tester (Test Suite Author) operate directly on the host environment (within isolated branches) to allow for Git commits and repository interactions without sandbox permission conflicts.

### **5.3 Resilience & Integrity Measures**

- **Database Fallbacks**: Operations like `AuditLog` writing use try/catch buffers to ensure that a non-critical database timeout does not halt the entire file-generation pipeline.
- **Git Safety**: If the local Git repository enters a detached head or conflicted state, the Transaction Manager aborts the active feature run, executes an aggressive cleanup (`git reset --hard && git clean -fd`), locks the UI, and provides the user with manual reset commands.
- **Read-Only History Constraint**: To preserve the integrity of the active sandbox, the backend MUST NOT execute `git checkout` when a user is browsing history (Time Travel). Historical file structures and contents MUST be served by querying Git directly (e.g., `git ls-tree`, `git show`).

### **5.4 Audit Log Data Structure (Prisma Schema)**

```prisma
model AuditLog {
  id                String   @id @default(uuid())
  runId             String
  run               Run      @relation(fields: [runId], references: [id], onDelete: Cascade)
  stepId            String   // Links to the Git Tag / Snapshot
  agentRole         String   // 'PM', 'Architect', 'Developer'
  actionSummary     String
  userAction        String?  // 'APPROVED', 'REJECTED', 'REVISED'
  artifactsModified Json     // JSON array of paths (native JSONB type)
  timestamp         DateTime @default(now())
}
```

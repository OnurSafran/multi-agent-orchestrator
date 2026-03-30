# **Multi-Agent Orchestrator: Development Roadmap**

This roadmap outlines the systematic evolution of the Multi-Agent Orchestrator. It enforces a strict bottom-up approach: physical persistence and deterministic state management must be flawless before any non-deterministic AI agents are introduced.

---

## **Phase 1: Foundation & The "Three Tiers of Truth"**

**Goal:** Establish the absolute base layer of data persistence, workspace management, and transactional safety.

### **1.1 Database Schema (Relational Truth)**
*   Initialize **Prisma** (SQLite/PostgreSQL).
*   Create models: `Run`, `RunSnapshot`, `ProjectMemory`, and `AuditLog`.
*   Configure strict **JSONB** typing for the Run Context.

### **1.2 Workspace Manager (Code Truth)**
*   Implement Git wrapper utility for isolated cloning and branching (`agent-feature/<run-id>`).
*   Implement programmatic commits and strict extraction of `base_commit_hash` and `latest_commit_hash`.

### **1.3 Transaction & Snapshot Engine**
*   Build atomic sync logic linking Database `RunSnapshot` records to Git Tags (`run-<id>-<step_name>`).
*   Implement the aggressive Rollback sequence: `git reset --hard <tag> && git clean -fd`.

**✅ Milestone 1:** The backend can programmatically initialize a workspace, make dummy commits, tag them, and successfully execute a hard rollback without orphaned files.

---

## **Phase 2: The Orchestrator Engine & Deterministic FSM**

**Goal:** Build the state machine that routes traffic, enforces HITL checkpoints, and protects against race conditions.

### **2.1 FSM Controller Loop**
*   Implement the core **Finite State Machine** (e.g., using XState or a custom strictly-typed transition engine).
*   Define all states (`idle`, `pm`, `awaiting_pm_approval`, `architect`, `developer`, `fixer`, etc.).

### **2.2 Run Context Serialization**
*   Build the read/write lock mechanism for updating the FSM's JSONB memory in the database.

### **2.3 Concurrency & Race Condition Guards**
*   Implement `attemptId` UUID generation for every transition.
*   Build the drop-policy middleware to reject asynchronous callbacks holding stale `attemptIds`.

**✅ Milestone 2:** A "dummy run" can successfully navigate the entire FSM lifecycle from start to finish, properly pausing at defined wait states and rejecting stale inputs.

---

## **Phase 3: Base Agent Architecture & Planning Agents**

**Goal:** Integrate LLM capabilities with strict schemas and implement the human-negotiated planning phases.

### **3.1 Polymorphic Agent Interface**
*   Create the `BaseAgent` class with centralized registry integration and prompt assembly.
*   Implement strict **Zod** schema validation for agent outputs, including the "retry-once-on-hallucination" logic.

### **3.2 Product Manager (PM) Agent**
*   Implement iterative story generation (outputs 3 JSON-formatted User Stories).
*   Wire up the FSM logic for Option Selection, Text Tweaks, and full Pivots.

### **3.3 Architect Agent**
*   Implement synthesis of `selected_story` into a strict JSON architecture schema and file tree.
*   Implement the conflict detection system against `ProjectMemory` (triggering `awaiting_migration_approval`).

**✅ Milestone 3:** The system can ingest a user prompt, safely halt for human selection of a generated User Story, and produce a fully validated technical architecture JSON.

---

## **Phase 4: The Greenfield & Validation Pipeline**

**Goal:** Translate architecture into initial code and generate the test suites required for verification.

### **4.1 Developer Agent (Greenfield)**
*   Implement the one-time, Host-Level Greenfield generation script.
*   Automate the initial Git commit and the update of `latest_commit_hash` in the FSM context.

### **4.2 Reviewer Agent (Static Analysis)**
*   Implement logic to read `git diff base..latest` and output the strict JSON array of code smells/issues.

### **4.3 Tester Agent (Test Suite Author)**
*   Implement the Host-Level agent that reads the architecture schema and authors executable test scripts directly into the feature branch.

**✅ Milestone 4:** The Orchestrator can generate a complete initial codebase and a corresponding test suite, committing both to the physical shadow workspace.

---

## **Phase 5: Sandboxing, Execution, & The Fixer Loop**

**Goal:** Safely execute generated code and establish the autonomous repair loop.

### **5.1 Ephemeral Docker Integration**
*   Implement the Docker Engine API to spawn temporary Node.js/Python containers.
*   Set up shadow mounting for the feature branch (preventing access to parent `.git`).

### **5.2 CI/CD Executor**
*   Implement the 300s TTL timeout envelope and offline networking (`--network none`).
*   Format `stdout/stderr` into the mandatory high-density JSON payload upon test failure or success.

### **5.3 Fixer Agent (Precision Patcher)**
*   Prompt and constrain the Fixer to surgical file updates rather than full rewrites.
*   Implement iterative Git commits, strictly overwriting `latest_commit_hash` on every patch.
*   Implement the `max_retries` counter leading to the `awaiting_user_intervention` state.

**✅ Milestone 5:** The system intentionally runs a failing test, passes the exact JSON error logs to the Fixer, which surgically patches the code and successfully re-runs the CI/CD step until it passes.

---

## **Phase 6: Real-Time Telemetry & The Thin Client (UI)**

**Goal:** Build the observer interface that gives users real-time visibility and control over the machine.

### **6.1 WebSocket Infrastructure**
*   Implement **Socket.IO** namespaces, broadcasting `FSM_STATE_CHANGED`, `WORKSPACE_SYNC`, and `AUDIT_LOG_ENTRY`.
*   Build the UI endpoints for triggering actions (`START_RUN`, `ROLLBACK_TO_STEP`, `USER_APPROVED`).

### **6.2 Core UI Layout & Workspaces**
*   Develop the **React/Vite** frontend using **Tailwind CSS**.
*   Build the FSM Progress Visualizer and the Action Feed (Audit Log).
*   Implement the Workspace Explorer file tree.

### **6.3 Safe Diffing & Terminal Integrations**
*   Implement live code diffs strictly using the REST output of `git diff <base>..<latest>`.
*   Embed **xterm.js** to stream piped Docker execution logs in real-time.

### **6.4 The Time Travel Debugger**
*   Implement the read-only historical slider utilizing `git show` and `git ls-tree` to prevent active workspace corruption.

**✅ Milestone 6:** A user can initiate a run via the UI, watch the agents work in real-time, approve the architecture, view the final codebase diff, and scrub backwards through the history timeline.

---

## **Phase 7: Advanced Workflows & Production Hardening**

**Goal:** Expand the SDLC capabilities to handle brownfield projects and ensure production-grade security.

### **7.1 Repository Analyzer (Brownfield Attachment)**
*   Implement Step 2.0: Deep-clone an existing repository provided via URL.
*   Build the analysis script to extract existing tech stack and database schemas into `ProjectMemory` prior to PM initiation.

### **7.2 Ephemeral Preview Deployments**
*   Integrate tunneling (e.g., **ngrok**) during the CI/CD execution phase to pipe live preview URLs to the Audit Log.

### **7.3 Security Hardening & Rate Limiting**
*   Enforce LLM generation timeouts (120s limit).
*   Sanitize all Git branch names and user inputs to prevent injection attacks within the host workspace manager.

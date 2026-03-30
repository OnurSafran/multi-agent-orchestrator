# Multi-Agent Orchestrator Documentation

Welcome to the documentation for the **Multi-Agent Orchestrator**. This system uses a Finite State Machine (XState v5) to coordinate multiple AI agents through a deterministic software generation lifecycle with **Human-in-the-Loop (HITL)** checkpoints, sandboxed Docker execution, Git-backed transactional workspaces, and a real-time telemetry dashboard.

---

## 🎯 Project Scope

### In-Scope

- **Deterministic Multi-Agent Orchestration**: XState FSM coordinating PM, Architect, Developer, Reviewer, Tester, Fixer, and CI/CD Executor agents.
- **Human-in-the-Loop (HITL)**: Mandatory approval gates for requirement analysis, system design, max-retry intervention, and final deployment.
- **Transactional Workspace**: Git-backed "Shadow Workspaces" with atomic commits, tagging, and granular rollbacks.
- **Persistence**: Full execution history (Audit Logs) and state snapshots (Run Snapshots) stored in SQLite via Prisma.
- **Sandboxed Execution**: Running generated code and tests within isolated Docker containers with 300s TTL and network isolation.
- **Real-Time Telemetry UI**: React/Vite dashboard with live FSM visualization, code diff viewer, workspace explorer, terminal streaming, and time-travel debugging.

### Out-of-Scope (Current)

- **Multi-tenant SaaS**: Single-user/single-run local development tool.
- **Real-time Collaborative Editing**: UI is for monitoring and approval, not a shared IDE.
- **Arbitrary Host Execution**: Code is strictly executed within Docker sandbox, not the host machine.

---

## 📖 Table of Contents

### 1. Product & Architecture

Core system design, data models, and integration contracts.

- [System Architecture & Design](./architecture/architecture-design.md): FSM engine, data model, sandboxing security.
- [Agent Strategies & Roles](./architecture/agents-execution.md): SDLC agent contracts (I/O) and polymorphic execution patterns.
- [User Interface Specification](./architecture/user-interface.md): Visual layout, pane requirements, and HITL UI behavior.
- [API & WebSocket Integration](./architecture/api-ui-integration.md): Socket.IO event contracts and REST API reference.
- [Persistence & Transactions](./architecture/state-memory-management.md): ACID model for workspaces using Git and DB Snapshots.
- [Development Roadmap](./architecture/roadmap.md): 7-phase bottom-up implementation plan.

### 2. Agent Specifications

Configuration, skills, and system prompts for each agent (loaded at runtime from YAML frontmatter).

- [Product Manager (PM)](./agents/pm.md): Clarifies user intent, generates 3 distinct user stories.
- [Architect](./agents/architect.md): Designs schemas, detects stack conflicts, issues dev instructions.
- [Developer](./agents/developer.md): Greenfield code generation within the sandbox.
- [Reviewer](./agents/reviewer.md): Static analysis via `git diff` with structured issue output.
- [Tester](./agents/tester.md): LLM-based test suite authoring with source code context.
- [Fixer](./agents/fixer.md): Surgical patching using CI/CD failure logs and review issues.
- [CI/CD Executor](./agents/cicd-executor.md): Docker-based test execution with JSON payload output.

### 3. Developer Resources

- [Developer Setup Guide](./dev-guide.md): Prerequisites, environment, database management, adding agents.

### 4. REST API Reference

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/runs` | List all runs |
| `GET` | `/api/runs/:id` | Get run details + audit logs |
| `GET` | `/api/runs/:id/diff` | Git diff (base..latest) for code viewer |
| `GET` | `/api/runs/:id/history/:stepId/files` | List files at snapshot (time travel) |
| `GET` | `/api/runs/:id/history/:stepId/files/:filepath` | Read file at snapshot |

### 5. Socket.IO Events

| Event | Direction | Description |
|-------|-----------|-------------|
| `START_RUN` | Client → Server | Initiate a new run |
| `CANCEL_RUN` | Client → Server | Cancel active run |
| `DELETE_RUN` | Client → Server | Delete run + workspace |
| `RETRY_RUN` | Client → Server | Retry failed/cancelled run |
| `ROLLBACK_TO_STEP` | Client → Server | Rollback to specific snapshot |
| `USER_APPROVED` | Client → Server | HITL: approve |
| `USER_REJECTED` | Client → Server | HITL: reject/revise |
| `USER_INTERVENTION_PROVIDED` | Client → Server | HITL: provide guidance |
| `FSM_STATE_CHANGED` | Server → Client | FSM state + context update |
| `AUDIT_LOG_ENTRY` | Server → Client | New audit log entry |
| `HITL_REQUIRED` | Server → Client | HITL checkpoint triggered |
| `TERMINAL_STREAM` | Server → Client | Live Docker stdout chunks |
| `TERMINAL_OUTPUT` | Server → Client | Final Docker execution result |
| `WORKSPACE_SYNC` | Server → Client | Full workspace file listing |
| `RUNS_UPDATED` | Server → Dashboard | Run status changed |
| `RUN_DELETED` | Server → Dashboard | Run removed |

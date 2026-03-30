# User Interface Architecture & Requirements

The UI must act as a transparent and real-time window into the backend Orchestrator FSM.

## 1. UI Philosophy: The Observer Pattern

The UI is a **thin client** that renders the state of the backend FSM. It does not contain business logic. For the communication protocol, see [api-ui-integration.md](api-ui-integration.md).

## 2. Global Layout & Panes

The interface follows a sleek, modern dark mode aesthetic with a focus on real-time feedback.

### 2.1 The Control Header (State Machine Visualizer)

- **Progress Bar**: Renders the active lifecycle as a dynamic horizontal progress bar. On a "Happy Path," the **Fixer** node remains hidden to simplify the view. If the FSM enters a regression loop (e.g., a test fails), the UI dynamically injects a Fixer node (colored amber/red) branching off the timeline to visually represent the active repair phase. It does not create persistent nodes for retries.
- **Active State**: Highlights the currently active agent with animated transitions.
- **Time Travel Debugger**: A horizontal timeline slider allowing users to scrub backwards to view historical file states (`RunSnapshots`) without permanently rolling back. Technical constraint: When scrubbing the timeline, the UI requests historical files and the directory structure via REST endpoints. The backend must strictly use `git show <tag>:<filepath>` to read file contents and `git ls-tree -r <tag>` to deduce the historical directory structure, where `<tag>` follows the strict format `run-<id>-<step_name>`. The backend must never execute `git checkout` for this read-only view, as it would overwrite the active sandbox workspace.

### 2.2 The Action View (Chat & Interaction Hub)

This is the primary area for user interaction and HITL (Human-in-the-Loop) events.

- **Initial Setup**: Captured via a "New Project Form" (Project Name, Git Repository, Initial Prompt).
- **Interactive Feed**: Displays the **Audit Log** in real-time using interactive cards.
- **HITL Modals**:
  - **PM Approval**: Card-based selection for User Stories (e.g., 3 radio buttons sending `{ choice: 0, tweak: "..." }`).
  - **Architect Approval**: JSON/Markdown view of the technical plan with "Approve" or "Reject/Revise" buttons.
  - **Migration Approval**: Prompted when the Architect detects a tech-stack conflict. Displays the proposed migration strategy for approval or revision.
  - **Intervention**: A text box for providing hints to the Fixer when max retries are exceeded.

### 2.3 The Workspace Explorer (Left Pane)

- **File Tree**: Visual mapping of the current sandbox workspace.
- **Live Diffs**: Displays the delta between the reference points from the Run Context: the `latest_commit_hash` (the "After" state) and the `base_commit_hash` (the "Before" state). The UI strictly uses the formula `git diff <base_commit_hash>..<latest_commit_hash>`. When the UI receives a `FILE_CHANGED` event containing a filepath, the UI lazily fetches the file diff via REST. This Git-based comparison ensures the UI avoids rendering mid-generation file fragments from the physical disk, which may be in an unstable state while an agent is active.

### 2.4 The Sandbox Terminal (Bottom/Right Pane)

- **xterm.js Integration**: Embedded read-only terminal piping live `stdout/stderr` streams from the Docker Sandbox.

## 3. Technology Stack

- **Frontend**: React + Vite (located in the `ui/` workspace).
- **Styling**: TailwindCSS.
- **Terminal**: `xterm.js` for sandbox logs.

## 4. UI Interaction Safety

- **State Lock**: All action buttons are disabled while the FSM is transitioning or performing a rollback to prevent race conditions.
- **Error Overlays**: System-level errors (e.g., DB loss) trigger a global "App Lock" with recovery instructions.

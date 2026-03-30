# Developer Setup Guide & Best Practices

## Prerequisites

| Tool    | Version | Required                        |
| ------- | ------- | ------------------------------- |
| Node.js | 20+     | Yes                             |
| npm     | 9+      | Yes                             |
| Docker  | 24+     | Yes (for sandbox execution)     |
| Git     | 2.30+   | Yes (for transaction branching) |

## Environment Variables

Create a `.env` file in the project root:

```bash
# Required
LLM_API_KEY=your-key-here

# Optional: Custom LLM Provider Endpoint
# LLM_BASE_URL=https://...

# Optional: Using Google Gemini (OpenAI-compatible)
# LLM_API_KEY=your-gemini-key
# LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai/

# Optional: Using Local Ollama
# LLM_BASE_URL=http://localhost:11434/v1

# Other
PORT=3001              # WebSocket server port (default: 3001)
NODE_ENV=development   # development | production
```

> **Note**: The `.env` file is gitignored. Never commit API keys.

---

## Quick Start

### Option A: Docker Compose (Recommended)

```bash
docker-compose up --build
```

- UI: `http://localhost:5173`
- Backend: `http://localhost:3001`

### Option B: Local Development

```bash
# Terminal 1: Backend
npm install
npm run db:migrate        # Initialize SQLite + Prisma
npm run start:server      # Start WebSocket server on :3001

# Terminal 2: Frontend
cd ui
npm install
npm run dev               # Start Vite dev server on :5173
```

### Option C: CLI Mode (Headless)

```bash
npm start "Build a CLI tic-tac-toe"
```

---

## Database Management

### Reset the Database

```bash
rm -f prisma/orchestrator.db    # Delete the SQLite file
npm run db:migrate              # Re-create from schema
```

### View Database Contents

```bash
npx prisma studio              # Opens a browser GUI for the DB
```

### After Schema Changes

```bash
npx prisma migrate dev --name describe_your_change
npx prisma generate            # Regenerate the Prisma client
```

---

## Testing

The project uses **Vitest** with domain-structured tests under `tests/`:

```bash
npm test                    # Run all tests (48 tests across 9 suites)
```

### Test Structure

```
tests/
├── setup.ts                # Global Prisma mock setup
├── unit/
│   └── core/               # Tools, schemas, memory utilities
└── integration/
    ├── controller/          # WorkflowController behavior
    ├── fsm/                 # XState transition logic
    ├── persistence/         # Git tags + DB snapshots
    └── sandbox/             # Docker container tracking
```

### Writing Tests

- Use global Prisma mocks from `tests/setup.ts`
- FSM tests should verify transitions via `createActor` + `actor.send()`
- Controller tests should mock `io` (Socket.IO server) and verify `.emit()` calls

---

## Adding a New Agent

### 1. Create the Config Spec

Create `docs/agents/<agent-name>.md` with a YAML block:

```yaml
name: "Agent Display Name"
role: "One-line description of what this agent does"
model: "gemini-2.5-flash-lite" # or your preferred model
systemPrompt: >
  Detailed instructions for the LLM...
skills:
  - "skill_name"
```

The `registry.ts` loader extracts this YAML at runtime.

### 2. Create the Agent Class

Create `src/agents/<AgentName>Agent.ts`:

```typescript
import { BaseAgent } from "../core/Agent.js";
import type { RunContext } from "../core/memory.js";

export class MyAgent extends BaseAgent {
  constructor() {
    super("<agent-name>"); // matches the docs/agents/ filename
  }

  async execute(context: RunContext): Promise<MyOutputType> {
    return this.invokeLlm(
      "System prompt override (optional)",
      `User prompt with ${context.originalPrompt}`,
      MyOutputSchema,
      "structured_output_name",
    );
  }
}
```

### 3. Register in the Factory

Add the agent to `src/core/factory.ts`:

```typescript
case '<agent-name>':
  return new MyAgent();
```

### 4. Add FSM States

Update `src/core/orchestrator.ts` to add the new state and transitions.

### 5. Add Controller Logic

Add a `case` to the `processState()` switch in `src/core/controller.ts`. The controller handles:

- Creating agent instance via `AgentFactory.create()`
- Running `agent.execute(context, signal)`
- Checking staleness via `isStale()` before sending FSM events
- Writing files via `writeToWorkspace()`
- Logging via `txManager.logAction()` for Git commit + DB snapshot

---

## Alternative Providers (Gemini, Ollama, etc.)

The orchestrator supports any OpenAI-compatible provider via `.env` or per-agent YAML config.

### Global Configuration

```bash
# Example for Gemini
LLM_API_KEY=your-gemini-key
LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai/
```

### Per-Agent Configuration

Specify `baseURL` and `apiKeyEnv` in the agent's markdown config:

```yaml
name: "Local Assistant"
model: "llama3"
baseURL: "http://localhost:11434/v1"
# apiKeyEnv: "OLLAMA_API_KEY"
```

### Common Model Names

| Provider | Model Name                                |
| -------- | ----------------------------------------- |
| OpenAI   | `gpt-4o`, `gpt-4o-mini`                   |
| Google   | `gemini-2.5-flash-lite`, `gemini-1.5-pro` |
| Ollama   | `llama3`, `mistral`, `phind-codellama`    |

---

## 🏛️ Core Architecture

### WorkflowController

The `WorkflowController` is the central coordinator between the XState FSM and external interfaces (WebSocket/CLI):

- **State Processing**: Subscribes to `agentMachine` and runs agent logic on each transition
- **Drop Policy**: Rejects stale callbacks via `activeAttemptId` comparison
- **Event Streaming**: Emits `FSM_STATE_CHANGED`, `AUDIT_LOG_ENTRY`, `TERMINAL_STREAM`, `HITL_REQUIRED` via Socket.IO
- **HITL Suspension**: Pauses the FSM while waiting for user input
- **Persistence**: Every state change → DB update + Git commit

### REST API

The backend exposes REST endpoints for UI hydration alongside Socket.IO for real-time events:

| Endpoint                                      | Purpose                               |
| --------------------------------------------- | ------------------------------------- |
| `GET /api/runs`                               | Dashboard: list all runs              |
| `GET /api/runs/:id`                           | Run detail + audit logs               |
| `GET /api/runs/:id/diff`                      | DiffViewer: `git diff base..latest`   |
| `GET /api/runs/:id/history/:step/files`       | Time Travel: file listing at snapshot |
| `GET /api/runs/:id/history/:step/files/:path` | Time Travel: file content at snapshot |

### UI Components

The React frontend (`ui/`) is built with Vite + Tailwind CSS v4:

| Component            | Purpose                                             |
| -------------------- | --------------------------------------------------- |
| `Dashboard`          | Project listing, new project modal, status overview |
| `Runner`             | Full run view with all sub-components               |
| `ControlHeader`      | 7-step pipeline progress bar with active state      |
| `ActionView`         | Audit trail + HITL approval forms                   |
| `WorkspaceExplorer`  | Hierarchical file tree with preview popover         |
| `DiffViewer`         | Per-file code diff (base..latest)                   |
| `SandboxTerminal`    | xterm.js streaming Docker execution output          |
| `TimeTravelDebugger` | Slider to scrub through Git snapshots               |

---

## Project Structure

```
multi-agent-orchestrator/
├── docs/
│   ├── README.md              # Documentation hub
│   ├── dev-guide.md           # This file
│   ├── agents/                # Agent YAML configs (loaded at runtime)
│   └── architecture/          # System design docs + roadmap
├── prisma/
│   └── schema.prisma          # SQLite data model
├── src/
│   ├── index.ts               # CLI entry point
│   ├── server.ts              # WebSocket + REST server
│   ├── agents/                # Agent class implementations
│   ├── core/                  # Orchestrator, controller, factory, schemas
│   │   ├── orchestrator.ts    # XState machine definition
│   │   ├── controller.ts      # WorkflowController (state processing)
│   │   ├── transaction.ts     # TransactionManager (Git + DB)
│   │   ├── tools.ts           # Workspace utilities (read/write/diff)
│   │   └── audit.ts           # AuditLogger
│   └── sandbox/               # DockerSandboxManager
├── tests/                     # Vitest test suite
├── ui/                        # React + Vite + Tailwind frontend
│   └── src/
│       ├── hooks/useRunState.ts  # Socket.IO state management hook
│       ├── pages/             # Dashboard, Runner
│       └── components/        # 7 reusable UI components
├── workspaces/                # Git shadow workspaces (generated)
├── Dockerfile
├── docker-compose.yml
└── package.json
```

---

## Code Style & Conventions

- **Structured outputs only**: All agent communication uses Zod schemas, never raw text.
- **Agent configs are docs**: `docs/agents/*.md` files are both documentation AND runtime config read by `registry.ts`.
- **State checks after async**: Always verify `actor.getSnapshot().value` before sending FSM events after an `await`.
- **Transaction awareness**: Every significant action should go through `txManager.logAction()` to maintain rollback integrity.
- **Error propagation**: Emit `socket.emit('ERROR', { message })` and update `Run.status` in the DB on failures.
- **Drop policy**: Always check `isStale()` after any async operation in the controller to prevent zombie state mutations.
- **Context safety**: Strip `txManager` from context before serializing to DB or Socket.IO to avoid circular references.

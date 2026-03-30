# Multi-Agent Orchestrator

An autonomous software development system orchestrating AI agents through a deterministic FSM lifecycle with real-time telemetry, transactional Git workspaces, and sandboxed Docker execution.

## Features

- **🤖 7 Specialized Agents** — PM, Architect, Developer, Reviewer, Tester, Fixer, CI/CD Executor
- **🔄 Deterministic FSM** — XState-powered state machine with strict transition guards and race condition protection
- **👤 Human-in-the-Loop** — Mandatory approval gates for requirements, architecture, and deployment
- **🔒 Sandboxed Execution** — Docker containers with 300s TTL, network isolation, and `.git` hiding
- **⏪ Time Travel Debugging** — Scrub backwards through Git snapshots to explore historical state
- **📊 Real-Time Telemetry** — WebSocket-based live FSM progress, audit logs, terminal streaming, and code diffs
- **💾 Transactional Persistence** — Atomic Git commits + SQLite snapshots with granular rollback

## Quick Start

```bash
# 1. Install dependencies
npm install
cd ui && npm install && cd ..

# 2. Environment setup
cp .env.example .env
# Edit .env with your LLM API key

# 3. Database
npx prisma migrate dev

# 4. Start backend (Terminal 1)
npm run start:server

# 5. Start UI (Terminal 2)
cd ui && npm run dev
```

- **Dashboard**: http://localhost:5173
- **Backend API**: http://localhost:3001

## Tech Stack

| Layer | Technology |
|-------|-----------|
| FSM Engine | XState v5 |
| Backend | Node.js, Express, Socket.IO |
| Database | SQLite via Prisma |
| Frontend | React 18, Vite, Tailwind CSS v4 |
| Sandboxing | Docker Engine API |
| LLM | OpenAI-compatible (Gemini, GPT-4o, Ollama) |
| Testing | Vitest |

## Architecture

```
User → Dashboard UI → Socket.IO → WorkflowController → XState FSM
                                        ↓
                              Agent Factory → BaseAgent → LLM
                                        ↓
                              TransactionManager → Git + SQLite
                                        ↓
                              DockerSandboxManager → Container
```

## Documentation

See the [docs/](./docs/) directory for detailed documentation:

- [Architecture & Design](./docs/architecture/architecture-design.md) — FSM engine, data model, sandboxing
- [Agent Specifications](./docs/agents/) — I/O contracts for each agent
- [Development Guide](./docs/dev-guide.md) — Setup, environment, adding agents
- [Roadmap](./docs/architecture/roadmap.md) — 7-phase development plan

## Testing

```bash
npm test          # Run Vitest suite (48 tests)
```

## License

ISC

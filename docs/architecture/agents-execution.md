# **Agent Strategies & Roles**

## **1. Polymorphic Execution (The Strategy Pattern)**

Agents share a common base interface but execute vastly different internal logic. This allows the Orchestrator to interact with a "Product Manager" and a "Docker Tester" using the same command pattern.

### **The Base Agent Interface**

- **identity**: Name, Role, System Prompt.
- **execute(context)**: Injects relevant Run Context (e.g., `architecture_plan`) into the prompt and returns a validated JSON response.
- **validate()**: Uses strict schema validation (Zod) to ensure the agent didn't "hallucinate" plain text. If an agent returns vague text, the Orchestrator rejects the response and **re-prompts the agent once** to format as JSON before failing the step.

## **2. Detailed SDLC Agent Contracts (I/O)**

### **2.0 Repository Analyzer (TODO)**

- **Trigger**: Intercepts `START_RUN` if a `gitRepo` parameter is provided.
- **Action**: Clones the repository and performs a shallow analysis of the file tree and configuration files to ingest the existing tech stack and schema into `ProjectMemory`.
- **Purpose**: Provides the PM and Architect with existing context to ensure generated code follows established project patterns.

### **2.1 PM (Human-Centric Iteration)**

Designed for "Negotiated Scope". Reads user prompts and generates 3 User Stories (JSON Array).

- **Selection:** User picks Option A (e.g., index 0, 1, or 2) from 3 generated User Stories.
- **Refinement:** User picks an option but provides a text "Tweak." The PM re-runs using the tweak + original context.
- **Pivot:** User rejects all. PM generates 3 entirely new approaches.
- **🛑 HITL Checkpoint**: The system pauses for user selection/revision before proceeding to architecture.

### **2.2 Architect**

- **Reads:** `selected_story` + `ProjectMemory`.
- **Action:** Designs technical schema, file tree, and tech stack. Upon HITL approval on a Greenfield run, the orchestrator commits the `tech_stack` to `ProjectMemory`.
- **Conflict Management:** The Architect is the only agent that regularly writes to/reads from `ProjectMemory`. If Run 1 used "Tailwind" and Run 2 asks for "CSS Modules", the Architect flags a conflict and asks for a migration plan by transitioning the FSM to the `awaiting_migration_approval` state. No silent denials.
- **🛑 HITL Checkpoint**: The user reviews the technical design (DB schema, API contracts) and must explicitly approve or request changes before code generation begins.

### **2.3 Developer (Greenfield)**

- **Reads:** `architecture_plan` and `selected_story`.
- **Action:** Writes initial codebase; performs initial Git commit. Must update `latest_commit_hash` in the Run Context after the branch is initialized and the initial code is pushed.
- **The Greenfield Split:** Code creation is strictly split. The Developer agent (a **Host-Level Actor**) runs exactly once per feature. If code fails review or testing, the system transitions to the Fixer. The Developer is never re-invoked for patching.

### **2.4 CI/CD Executor**

The CI/CD Executor handles the post-development lifecycle, spanning environment setup, test execution, and deployment.

- **Reads:** `architecture_plan`, codebase configuration, and generated test files.
- **Action**: 
  1. **Setup**: Executes environment setup scripts inside the sandbox (e.g., `npm install`).
  2. **Execution**: Runs the test suite authored by the Tester.
  3. **Deployment**: Executes deployment scripts if all validation steps pass.
- **Feedback**: Wraps `stdout/stderr` from all phases (setup, test, deploy) in the unified high-density JSON payload. Discard the minimal `{"status": "pass"}` payload. Enforce the strict schema: `{"agent": "ci_cd_executor", "exit_code": 0, "status": "pass", "stdout": "...", "stderr": "..."}`.
- **Constraint:** If dependencies or tests fail, the Executor routes the FSM to the Fixer.

### 2.5 Reviewer & Tester (The Testing Void)

To ensure the Fixer can work, these agents must provide high-density data.

- **Reviewer**: Strictly dry-reads the code. It analyzes for architectural adherence, logic flaws, and code smells.
- **Tester (Test Suite Author)**: Reads the `architecture_plan` and `selected_story` to author the test files via LLM, then **commits them to the feature branch**. It operates as a **Host-Level Actor** on the host environment (not the sandbox) to ensure it can interact with the Git workspace.
- **Mandatory JSON Payload Example (Reviewer):**  
  ```json
  [
    {  
     "file": "src/app.ts",  
     "line": 45,  
     "error": "Property 'user' does not exist",  
     "severity": "blocker"  
    }
  ]
  ```

### 2.6 Fixer (Precision Patching)

Unlike the Developer, the Fixer (a **Host-Level Actor**) is heavily prompted to be surgical.

- **Reads:** `architecture_plan`, `latest_commit_hash`, and the `review_issues` / `ci_cd_logs`.
- **Trigger**: Triggers if the Reviewer reports a `REVIEW_FAIL` or the CI/CD Executor reports an `EXECUTION_FAIL` (setup or test).
- **Constraint:** It is **forbidden from rewriting the entire project**. It must provide targeted file updates to resolve specific JSON-encoded issues, committing fixes as new Git commits. It strictly overwrites the `latest_commit_hash` on every subsequent patch. Tying the UI's diff requests to the formula `git diff <base_commit_hash>..<latest_commit_hash>` guarantees the user only sees complete, atomic changes rather than mid-generation file fragments.
- **🛑 HITL Checkpoint**: If the Tester/Fixer loop exceeds max retries, the system inherently pauses to ask the user for intervention (`USER_INTERVENTION_PROVIDED`) to prevent infinite hallucination loops.



### 2.7 Programmatic Feedback Contracts

Autonomous repair relies entirely on the quality of feedback.

- **JSON Guarantees**: Raw text "chats" between agents are strictly forbidden. All inter-agent communication flows through the FSM Run Context as validated JSON.
- **Actionable Cues**: Agents like the Reviewer and Tester must output highly specific fault objects (e.g., specifying file paths, line numbers, and exact error messages). Vague outputs immediately fail Zod validation before they can pollute the FSM context.

## **3. Technical Implementation Details**

This section describes the underlying class structure and registry patterns that enable agent polymorphism.

### **3.1 The Base Agent Class**

Most LLM-powered agents inherit from a common base class that handles boilerplate operations:

- **Registry Integration**: Automatically loads the agent's identity, system prompt constraints, and target model from a centralized configuration registry (e.g., `src/config/agents.yaml`).
- **Context Assembly**: Reads the Run Context to inject the current `architecture_plan`, `selected_story`, and relevant active variables into the LLM prompt.
- **Standardized Registry Logic**: The central orchestrator uses a Factory pattern to instantiate the correct agent strategy based on the current FSM state, passing it the active Run Context.

### **3.2 Polymorphic Strategy Implementations**

By encapsulating logic inside distinct strategies, agents execute vastly different behaviors without changing the orchestrator's interface:

1.  **Repository Analyzer (TODO)**: Clones and ingests existing codebases into `ProjectMemory`.
2.  **PM (Product Manager)**: Focuses on iterative generation and handles appending revision requests to the FSM context.
3.  **Architect**: Synthesizes the chosen user story against the `ProjectMemory` to output a strict technical schema and file tree.
4.  **Developer (Greenfield)**: Focused purely on initial translation; commits output directly to the Git workspace.
5.  **CI/CD Executor**: Bridges generation, validation, and deployment by installing dependencies, running tests in the sandbox, and returning the unified high-density JSON payload to the Orchestrator.
6.  **Reviewer**: Reads the `git diff` of the latest commit to output a structured array of actionable logic/architectural issues.
7.  **Tester (Author)**: Authors and commits test suites based on the architecture plan while operating on the host environment.
8.  **Fixer (The Patcher)**: Heavily prompted to _patch_ rather than rewrite, committing fixes as new Git commits and strictly overwriting `latest_commit_hash` on every patch.

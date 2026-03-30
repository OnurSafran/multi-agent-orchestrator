# Feature: Automated Test Generation & Chaos Testing

## Overview
This feature introduces a systematic, multi-tier approach to test generation within the Multi-Agent Orchestrator. It ensures that generated code is not only correct but also resilient, while providing a mechanism (Chaos Testing) to validate the autonomous repair capabilities (Fixer Loop) of the system.

## 1. Multi-Tier Agentic Testing Strategy
The `TesterAgent` is enhanced to handle three distinct tiers of testing:

### Tier 1: Happy Path (Requirement-Driven)
*   **Goal**: Ensure core feature alignment with User Stories and Architecture Plans.
*   **Input**: `selected_story`, `architect_instructions`.
*   **Output**: Unit and integration tests for primary functional requirements.

### Tier 2: Boundary & Edge-Case (Robustness-Driven)
*   **Goal**: Detect potential runtime failures before they occur in production.
*   **Mechanics**: The agent identifies Zod schemas or types in the source code and generates tests for:
    *   Empty strings/arrays.
    *   `null` and `undefined` values.
    *   Large numeric payloads.
    *   Rapid-fire concurrent requests.

### Tier 3: Regression (Failure-Driven)
*   **Goal**: Prevent repeated bugs and refine the "Code Memory" of the project.
*   **Mechanics**: Triggered during the Fixer Loop.
    *   Input: `ci_cd_logs` (stderr/stdout) from a failed run.
    *   Process: The `TesterAgent` analyzes the specific failure reason and authors a regression test that isolates the bug.
    *   Success: The `FixerAgent` implements the fix, and the new regression test passes.

---

## 2. Chaos Testing Framework (The "Chaos Agent")
To validate **Phase 5 (Sandboxing & Fixer Loop)**, we introduce a verification layer that simulate failures.

*   **Failure Injection**: Programmatically inject subtle bugs (e.g., swapping logical operators, removing mandatory fields, adding `throw` statements) into the `DeveloperAgent` output.
*   **Loop Validation**:
    1.  Inject Bug.
    2.  Run `TesterAgent` → Expect Fail.
    3.  Run `FixerAgent` → Fix code.
    4.  Run `TesterAgent` → Expect Pass.
*   **Telemetry**: Track the "Mean Time To Repair" (MTTR) and success rate for different categories of bugs.

---

## 3. Internal Verification Generator
A utility for developers of the Orchestrator itself to maintain consistency across Phase milestones.

*   **Location**: `scripts/verify-generator.ts`
*   **Function**: Parses `roadmap.md` and generates boilerplate `verify-phase[N].ts` scripts that include:
    *   XState actor initialization.
    *   Event sequence mockups.
    *   State assertion blocks.

## 4. Architectural Impact
*   **FSM Transitions**: No new states required; logic is handled within the `tester` and `fixer` states.
*   **Memory**: `RunContext` will store a `regressionTestCount` to track repair efficiency.
*   **Context Payload**: `ci_cd_logs` are now a first-class citizen for the `TesterAgent` during retries.

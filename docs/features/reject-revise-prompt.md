# Feature: Reject/Revise Contextual Feedback [Status: Implemented]

## Overview
This feature refines the Human-in-the-Loop (HITL) workflow by introducing a more granular and context-aware feedback loop. It distinguishes between a "Silent Retry" (Rejection) and a "Contextual Revision" (Revision), ensuring agents have the maximum possible context to improve their outputs while avoiding the "defensive over-correction" often caused by generic rejection messages.

## Interaction Rules

### 1. USER_REJECTED (Regenerate)
- **Behavior**: The workflow transitions back to the previous agent state.
- **Feedback**: **No additional feedback string is added** to the `context.feedback` array.
- **User Intent**: "I don't like this result, try again with the same instructions."
- **Benefit**: Leverages LLM non-determinism without introducing negative bias or confusing the model with "failure" messages.

### 2. USER_REVISED (Contextual Revision)
- **Behavior**: The workflow transitions back to the previous agent state.
- **Feedback**: A structured multi-part entry is added to `context.feedback`:
    - `[Proposed Solution]`: A summary or JSON representation of the agent's last output.
    - `[User Revision Prompt]`: The specific feedback provided by the user.
- **User Intent**: "I like the direction but change these specific details."
- **Benefit**: Provides the agent with a "Before vs. After" map, significantly increasing the probability of a successful secondary attempt.

## Implementation Details

### 1. UI Enhancements (`ui/src/components/ActionView.tsx`)
- **State Management**: Added `feedbackMode` local state to toggle between "none" (Approve/Regenerate) and "revise".
- **Conditional UI**:
    - **Regenerate** button: Triggers `USER_REJECTED` (silent).
    - **Revise** button: Opens an interactive `textarea` for specific instructions.
    - **Submit Revision**: Triggers `USER_REVISED` with the structured tweak.

### 2. FSM & Core Logic (`src/core/orchestrator.ts`)
- **Modified `saveTweak`**: Automatically bridges the last agent output (PM or Architect) into the `[Proposed Solution]` block for revisions.
- **Modified `resetForPivot`**: Removed hardcoded rejection bias to enable silent retries.

### 3. Agent Prompting (`src/core/Agent.ts`)
- **Enhanced `assemblePrompt`**: Detects structured feedback markers and formats them for optimal LLM context, ensuring the agent understands it is looking at its own previous work.

## Verification & Results

### Automated Tests
- **Unit Tests**:
    - `tests/unit/core/agents.test.ts`: Verified structured prompt assembly logic.
    - `tests/unit/core/orchestrator.test.ts`: Verified FSM actions for silent retry and structured feedback capture.
- **Status**: All 9 unit tests passing.

### Manual Verification
- **Regenerate**: Confirmed that models perform unbiased retries on the same prompt.
- **Revise**: Confirmed that PM/Architect agents correctly receive their previous output as context for specific changes (e.g., changing tech stack or story focus).

## Benefits
- **Higher Accuracy**: Agents are guided by their own previous state plus user delta.
- **Reduced Hallucinations**: Eliminates "guesswork" when a user requests a change.
- **Better Audit Trail**: The logs clearly show the `Original -> Revised -> Final` progression.

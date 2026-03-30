# Feature: FSM Context Panel

## Overview
The FSM Context Panel provides real-time visibility into the Orchestrator's internal state machine (FSM) context. This allows users to understand the "knowledge base" the agents are working with at any given step, including the original prompt, the PM's proposed stories, and the Architect's selected tech stack.

## Analysis Findings

### 1. Data Source: `RunContext`
The backend already maintains a comprehensive `RunContext` in `src/core/memory.ts`. This context is updated by the `agentMachine` in `src/core/orchestrator.ts` as it transitions through various states.

**Key fields available:**
- `originalPrompt`: The initial instruction provided by the user.
- `pmOutput`: Contains the 3 generated stories.
- `selectedStoryIndex`: Identifies which story was approved by the user.
- `architectOutput`: Contains the `techStack`, `schemaSuggestions`, and `instructions` for the developer.

### 2. Frontend Connectivity Gap
While the backend emits the full context via the `FSM_STATE_CHANGED` socket event, the `useRunState` hook (`ui/src/hooks/useRunState.ts`) currently discards most of this data. It only extracts the `runId` and `runState`. 

> [!IMPORTANT]
> To support the Context Panel, the `useRunState` hook must be updated to store the full `runContext` in local state and expose it to components.

### 3. UI Layout Integration
The current `Runner` page (`ui/src/pages/Runner.tsx`) uses a structured layout:
- **Left Sidebar**: `WorkspaceExplorer` (File tree)
- **Main Content**: `ActionView` (Status, HITL interactions, Progress)
- **Right Sidebar**: `SandboxTerminal` (Live execution logs)

The "Context Panel" is best suited as a **tabbed interface** in the right sidebar, allowing users to switch between the "Terminal" and "State Context" without cluttering the main workspace.

## Proposed Architecture

### 1. Context Exposure (`ui/src/hooks/useRunState.ts`)
- Update `useRunState` to include `runContext: RunContext | null` in its return object.
- Update the `FSM_STATE_CHANGED` listener to call `setRunContext(data.context)`.

### 2. Component Design (`ui/src/components/FsmContextPanel.tsx`) [NEW]
A premium, glassmorphism-styled component that sections the data:
- **Input Context**: Displays the `originalPrompt` in a read-only code block or quoted section.
- **Product Context**: Shows the `title` and `description` of the selected story from `pmOutput`.
- **Engineering Context**: Lists the `techStack` as badges and provides a scrollable view of the `schemaSuggestions`.

### 3. Sidebar Enhancement (`ui/src/pages/Runner.tsx`)
- Introduce a `activeSidebarTab` state ('terminal' | 'context').
- Add a tab switcher in the `SandboxTerminal`'s header area (or a shared sidebar wrapper).

## Benefits
- **Architectural Transparency**: Users can see the exact "Blueprint" the Developer agent is following.
- **Improved Debugging**: Simplifies identifying whether a failure was due to a poor prompt, a bad PM story, or a Developer implementation error.
- **Enhanced HITL**: Provides the user with the "Full Picture" before they are asked to approve or revise an agent's work.

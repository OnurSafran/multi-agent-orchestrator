# Feature: Enhanced Audit Logging [Status: Implemented]

## Overview

Audit logs are the source of truth for the "Three Tiers of Truth" in the Multi-Agent Orchestrator. They provide a persistent, historical record of agent actions, user decisions, and workspace changes. This feature addresses gaps in the current logging coverage and enriches the content of log entries to improve observability and debugging.

## Analysis Findings

### 1. Missing Persistent Audit Logs

While the system emits transient `AUDIT_LOG_ENTRY` socket events for many states, several critical transitions lack persistent `TransactionManager.logAction` calls (which create DB records and Git snapshots):

- **Architect Completion**: When the Architect Agent finishes designing the tech stack, no persistent log is created. The system only logs the initial "Architect Agent is designing..." message via socket.
- **User Revisions**: When a user selects "Revise" and provides a tweak (triggering `USER_REVISED`), the action is processed by the FSM but not recorded in the audit log.
- **Project Initialization**: The start of PM and Architect phases are only logged as transient "SYSTEM" messages, making it hard to track when an agent actually _started_ its work in the history.

### 2. Low-Density Summaries

Current log summaries are often generic (e.g., "PM generation complete"). They lack the "richness" required for a quick glance at the history without drilling into snapshots:

- **PM Logs**: Missing the initial prompt context and the specific story themes proposed.
- **Architect Logs**: Missing the selected tech stack or detected infrastructure conflicts.
- **User Action Logs**: Current logs for approvals (e.g., "Selected Story: X") are good, but "User Tweak" or "User Guidance" logs are missing from the audit trail.

### 3. Missing Workflow Milestones

The user specifically noted the following logs are expected but often missing or under-informative:

- "Pm started on stories"
- "Pm proposed stories"
- "User wanted revise"
- "Architecture started"
- "Architecture proposed tech stack"

## Proposed Interaction Rules & Logging Map

To achieve the desired observability, the following mapping should be implemented in `WorkflowController.processState`:

| Event/State            | Trigger           | Proposed Audit Log Summary                                                                    | Persistent (Git/DB)? |
| :--------------------- | :---------------- | :-------------------------------------------------------------------------------------------- | :------------------- |
| **PM Start**           | `pm` state entry  | `Pm started on stories for project: [ProjectName]`                                            | **NEW**              |
| **PM Proposed**        | `PM_DONE`         | `Pm proposed [N] stories. Themes: [Theme1, Theme2...]. Initial Prompt: "[Prompt snippet]..."` | **ENRICHED**         |
| **User Revise**        | `USER_REVISED`    | `User wanted revise: "[Tweak]"`                                                               | **NEW**              |
| **Story Selected**     | `USER_APPROVED`   | `Story Selected: "[Story Title]". [Selected story description snippet]`                       | **ENRICHED**         |
| **Architecture Start** | `architect` entry | `Architecture started for: "[Story Title]"`                                                   | **NEW**              |
| **Architecture Done**  | `ARCHITECT_DONE`  | `Architecture proposed tech stack: [Stack1, Stack2...]. Resolving [N] conflicts.`             | **NEW**              |
| **Arch Approved**      | `USER_APPROVED`   | `Architecture proposed tech stack approved: [Stack Summary]`                                  | **ENRICHED**         |

## Enrichment Details

### 1. PM Generation Completion

Instead of a generic "PM generation complete", the summary should include:

- **Project Context**: The name of the project.
- **Initial Prompt**: A snippet of the user's original request.
- **Proposed Themes**: A comma-separated list of the titles of the generated stories.

### 2. Story Selection

When a user approves a story, the log should not just say "Selected Story: X", but also include:

- **Title**: The full title of the story.
- **Summary**: A brief snippet of the story's objective/description.

### 3. Architecture Phase

The current gaps in the architecture phase should be filled with:

- **Start Log**: Identifies when the architect begins working on a specific story.
- **Proposal Log**: Summaries the proposed technologies and any conflict resolutions (if applicable).
- **Approval Log**: Confirms the final tech stack that will be used for development.

## Proposed Architecture

### 1. Unified Logging Interface (`src/core/controller.ts`)

The `WorkflowController.processState` method should be updated to ensure that every meaningful transition in the table above triggers a `TransactionManager.logAction` call. This ensures that the Git snapshot and DB record are created synchronously with the state change.

### 2. Implementation specifics

#### Capturing User Feedback

Update the `awaiting_..._approval` handlers to record the "User wanted revise" action:

```typescript
else if (decision.type === 'REVISED') {
  if (context.txManager) {
    await context.txManager.logAction('USER', `User wanted revise: ${decision.tweak}`, context, 'REVISED');
  }
  this.actor.send({ type: 'USER_REVISED', tweak: decision.tweak });
}
```

#### Architect Phase Completion

A dedicated `logAction` call must be added to the `architect` case after the agent execution but before sending the `ARCHITECT_DONE` event:

```typescript
case 'architect':
  // ... agent execution ...
  if (context.txManager) {
    const stack = archOutput.techStack?.join(', ') || 'standard stack';
    await context.txManager.logAction('SYSTEM', `Architecture proposed tech stack: ${stack}`, context, undefined, [], 'arch-done');
  }
  this.actor.send({ type: 'ARCHITECT_DONE', architectOutput: archOutput });
```

### 3. Dynamic Summary Builders

To maintain clean code in `controller.ts`, we should implement helper methods to build the "Enriched" summary strings from the agent outputs.

## Benefits

- **Improved Observability**: Developers and users can see exactly _what_ was proposed and _why_ it was changed without opening JSON snapshots.
- **Stronger Audit Trail**: Revisions are now part of the persistent history, making it easier to see the evolution of a project.
- **Consistency**: High-level status messages now match the persistent audit records.

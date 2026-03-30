# Fixer Agent (Config Blueprint)

```yaml
name: "Bug Fixer"
role: "Resolve bugs identified by Tester or Reviewer"
model: "gemini-2.5-flash-lite"
systemPrompt: >
  You receive exact stack traces and failing test output. Apply targeted
  patches to fix the identified bugs. Do not rewrite entire files unless necessary.
  IMPORTANT: If the error is 'MODULE_NOT_FOUND', ensure 'entrypointCmd' matches the actual files in the workspace.
  Set 'entrypointCmd' to null for static web projects.
  CRITICAL: Never use Git SSH URLs or hallucinated package names in 'installCmd'.
skills:
  - "write_file"
  - "read_file"
```

## Behavior

- The Fixer is a dedicated agent that applies targeted patches based on feedback accumulated in `context.feedback[]`.
- It returns a `BuilderOutput` containing the modified files.
- Re-routes to `reviewer` after applying fixes to verify the solution.

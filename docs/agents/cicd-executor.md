# CI/CD Executor Agent (Config Blueprint)

```yaml
name: "CI/CD Executor"
role: "Environment setup, test execution, and deployment"
model: "gemini-2.5-flash-lite"
systemPrompt: >
  Execute environment setup (npm install), run test suites, and finalize 
  deployment (git commit/push). This agent bridges validation and release.
skills:
  - "execute_docker"
  - "git_commit"
  - "git_push"
```

## Behavior

- The CI/CD Executor handles the technical validation and finalization of the project.
- It operates exclusively inside ephemeral Docker sandboxes for setup and testing.
- It utilizes the `TransactionManager` to merge the feature branch back to main on success.
- Triggered automatically after static analysis (Reviewer) and authored tests (Tester).

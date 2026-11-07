# Open with Codex

Start Codex in this directory (`Cargo.toml` at root). Give it this prompt:

```text
Read AGENTS.md and PLANNER.md, then follow TASK_STATUS.json and TASKS.md.
Work continuously through unblocked tasks in dependency order. Verify tests in real time, fix compile errors and migration failures first, then add missing Keycloak parity modules and negative security tests. Record real command outputs under evidence/<TASK-ID>/ and update PROGRESS.md and TASK_STATUS.json each iteration. Do not declare tasks done without evidence, and never bypass authentication/signatures/tenant checks for green tests. Stop only for genuine external blockers or decisions; otherwise continue.
```

Suggested first command: `cargo check --workspace --all-targets` after toolchain setup. See `PLANNER.md` for environment.

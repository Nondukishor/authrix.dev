## Summary

<!-- Briefly describe what this pull request changes and why. -->

## Type of Change

- [ ] Bug fix
- [ ] New feature
- [ ] Documentation update
- [ ] Refactoring / chore
- [ ] Security hardening

## Verification

<!-- List the commands and tests you ran to verify these changes. -->

- [ ] `cargo fmt --all -- --check`
- [ ] `cargo test --workspace --all-targets --locked`
- [ ] `cargo clippy --workspace --all-targets --locked -- -D warnings`
- [ ] `pnpm lint && pnpm typecheck && pnpm build`

## Security Checklist (if applicable)

- [ ] Preserves tenant and realm isolation
- [ ] Preserves deny-by-default authentication/authorization checks
- [ ] Includes both positive and negative test cases for security-sensitive paths
- [ ] No secrets, tokens, or real user data added

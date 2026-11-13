# Code actions (ACTIONS-01)

A code action is reviewed WebAssembly code that runs on one **blocking** trigger in one environment (realm). It decides like a blocking webhook: allow, optionally with extra claims, or deny. Code never runs inside the identity API process.

Implementation: `backend/crates/identity-api/src/actions.rs`, `backend/crates/identity-action-runner/`, migration `0073_realm_code_actions.sql`, dashboard page *Actions → Code* (`apps/dashboard/app/components/code-actions.tsx`). Webhook delivery changes made in the same task are described in `docs/HOOKS.md`.

## Triggers and order

| Trigger | When | Claims |
|---|---|---|
| `pre_registration` | Before a self-service sign-up creates the user | Not allowed |
| `post_login` | Before an authorization code is redeemed | Added to ID token, introspection and the refresh family |
| `credentials_exchange` | Before an RFC 8693 token exchange is granted | Added to the exchanged token |

Notification triggers (`post_registration`, `post_change_password`) do not take code actions: an action has no network or storage, so it could not do anything there.

An environment has at most one action per trigger. When both an action and a webhook exist for a trigger:

1. The published action runs first. If it denies, the webhook is not called.
2. The webhook runs. It may add claims, but if it returns a claim the action already set, the request is denied (`claim_conflict`).

## Execution contract

The source is **WebAssembly text** (WAT). It is compiled when a version is saved; reviewers read exactly the text that was compiled, and the module's SHA-256 is stored and checked before every run.

The module:

- must not **import** anything: no WASI, no host functions, no imported memory or tables. It therefore has no clock, randomness, files, network, environment, logging or secrets;
- must not have a start function;
- exports `memory`, `alloc(len: i32) -> i32` and `run(ptr: i32, len: i32) -> i64`.

The runner calls `alloc` with the input length, writes the UTF-8 JSON input there, and calls `run`. `run` returns `(out_ptr << 32) | out_len` for a UTF-8 JSON answer in its memory.

Input:

```json
{"trigger":"post_login","realm_id":"…",
 "event":{"user":{"id":"…","username":"…","email":"…","email_verified":true},
          "client":{"client_id":"…"},"scope":"openid",
          "authentication":{"amr":["pwd"],"acr":"…","auth_time":1762559990}}}
```

The event is the same one blocking webhooks receive. It never contains passwords, hashes, codes, tokens, client secrets, signing secrets or session identifiers.

Answer: `{"allow": true, "claims": {...}}`, `{"allow": true}`, or `{"allow": false, "reason": "…"}`. Anything else denies. The rules of `hooks::decision` apply: no unknown keys, at most 32 claims and 4096 bytes, and no reserved protocol claims (`iss`, `sub`, `aud`, `exp`, `nonce`, `acr`, `amr`, `sid`, `cnf`, `scope`, `client_id`, …).

Fixed limits: source 128 KiB, module 256 KiB, input 64 KiB (room for two 16 KiB metadata objects in `event.user`), answer 8 KiB, memory 16 MiB, 20 000 000 fuel units, one instance, one table of at most 10 000 elements. The action's own wall-clock timeout is 100–10 000 ms (default 2000).

A minimal action that always allows and adds `tier`:

```wat
(module
  (memory (export "memory") 1)
  (data (i32.const 1024) "{\"allow\":true,\"claims\":{\"tier\":\"gold\"}}")
  (func (export "alloc") (param i32) (result i32) i32.const 4096)
  (func (export "run") (param i32 i32) (result i64)
    i64.const 0x0000040000000027))
```

## Isolation

Each execution starts a new `identity-action-runner` process (path from `ACTION_RUNNER_PATH`; the API image sets it). The API:

- clears the environment (only `PATH` and `HOME` pass through, for container launchers);
- sends the module and input on stdin, reads at most 64 KiB from stdout, discards stderr;
- kills the process at the action's timeout.

Before compiling any untrusted byte, the runner:

1. sets resource limits: 2 s CPU, no file writes (`FSIZE` 0), no core dumps, 8 descriptors, no new processes (`NPROC` 0), 1 GiB address space;
2. installs a seccomp filter (no-new-privileges) that answers `EPERM` to socket, connect, bind, accept, send, exec, clone/fork, open/openat, mkdir/unlink/rename/link/chmod/chown, truncate, ptrace, mount, namespace, bpf, perf, io_uring, userfaultfd, keyring, memfd and module calls.

Inside, Wasmtime (Cranelift, no WASI, no component model, no copy-on-write images, no virtual-memory reservations) runs the module with fuel metering and a store limiter.

**Fail closed.** At API startup the runner must pass `self-test`: confine itself, prove that opening a file, binding a socket and starting a process are all refused, and still run a probe module. It must report all of `no_imports`, `fuel`, `memory_limit`, `rlimits` and `seccomp`. Otherwise the runtime is *unavailable*:

- `GET …/actions/runtime` says why;
- no version can be published (409);
- a published, enabled action denies its trigger (`runtime_unavailable`) until it is disabled.

The runner refuses to run at all on systems other than Linux (`isolation_unavailable`): there is no unconfined fallback. Host (macOS) regressions use `scripts/action-runner-docker.sh`, which runs the Linux runner in a container with `--network none --read-only --cap-drop ALL --security-opt no-new-privileges --pids-limit 8 --memory 256m`.

## Lifecycle and review

Every change is a new, immutable version.

```
draft --submit--> in_review --approve--> approved --publish--> published --(next publish)--> retired
                           \--reject---> rejected                    ^                        |
                                                                     +------ publish (rollback)
```

- **Four-eyes.** Approve and reject must come from a different person than the version's author. The API returns 403 and the database refuses it too (`realm_action_versions_four_eyes`). A workspace with one administrator therefore cannot publish code: add a second administrator.
- **Publish** needs an approved (or, for a rollback, retired) version and an available runtime. It retires the previously published version and makes this one the action's live version, in one transaction.
- **Rollback** is publishing a retired version again. It was approved before and its module hash is unchanged.
- **Disable** (`PATCH {enabled:false}`) stops the action from running without touching its versions. **Delete** removes the action and all versions.
- Rejected versions cannot be published or re-reviewed; submit a new version.

## Management API

All endpoints are under `/realms/{realm}/buyer-api/actions` and need a browser session, a same-origin request for writes and `admin:authentication:manage` in the realm's tenant. Another tenant's or environment's action returns 404.

| Method | Path | Body | Result |
|---|---|---|---|
| GET | `/runtime` | — | `{available, reason, isolation}` |
| GET | `` | — | Actions with their live version number |
| POST | `` | `{name, trigger, timeout_ms?}` | 201. 409 if the trigger already has an action; 400 for a notification trigger |
| PATCH | `/{id}` | `{name?, enabled?, timeout_ms?}` | The action |
| DELETE | `/{id}` | — | 204 |
| GET | `/{id}/versions` | — | Latest 50 versions with source, module hash and size, status, author, reviewer and notes |
| POST | `/{id}/versions` | `{source, notes?}` | 201 draft. 400 if the source does not compile or breaks the contract |
| POST | `/{id}/versions/{version}/{submit\|approve\|reject\|publish}` | `{note?}` | The version. 409 for a step not allowed from its status; 403 when the author reviews |

## Audit

- Management: `action.created`, `action.updated`, `action.deleted`, `action.version_created`, `action.version_submitted`, `action.version_approved`, `action.version_rejected`, `action.version_published` (with `rollback`). Actor is the user.
- Execution: `action.executed` by `system`, with version, outcome and duration.
- Audit details never include source code, module bytes, inputs or answers; versions are identified by number and module hash.
- Execution outcomes: `allowed`, `denied`, `reserved_claim`, `claims_too_large`, `invalid_response`, `timeout`, `runtime_unavailable`, `integrity_failed`, `imports_forbidden`, `invalid_module`, `missing_export`, `fuel_exhausted`, `limit_exceeded`, `trap`, `invalid_memory_access`, `invalid_output`, `output_too_large`, `isolation_unavailable`, `engine_unavailable`, `runner_error`.

## Integrations

There is no package installation, npm/Node.js runtime, outbound HTTP or secret store for actions. Third-party systems integrate through the existing reviewed extension point: signed webhooks (`docs/HOOKS.md`) and the webhook template library. Adding a new capability to actions (for example an allow-listed outbound call or a secret) requires a new, reviewed host function and an update to this contract; it is never enabled implicitly.

## Known limits

- Isolation is enforced by process limits, a seccomp deny-list and Wasmtime. The runner runs as the API's user; there is no separate user, namespace or VM. An allow-list filter, a dedicated user or gVisor/Firecracker would further reduce the kernel attack surface.
- Container start-up in the host test harness adds about a second per execution; in the API image the runner is a local process.
- Actions cannot log; operators see only outcomes and durations.
- No per-tenant execution quota or rate limit beyond each execution's own limits.
- No independent security review of the runner yet. Do not treat this as production-ready.

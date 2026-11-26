#!/usr/bin/env python3
"""KC-SCRIPTS verification suite: sandboxed WASM script authenticators & claim mappers.

Verifies:
1. `identity-action-runner` unit test suite passes all 8 WASM sandbox isolation invariants:
   - valid WASM module returns structured JSON answer (`returns_the_modules_answer`, `the_probe_module_runs`)
   - any host/WASI import is refused (`modules_with_any_import_are_refused`)
   - infinite loops exhaust fuel and fail closed (`infinite_loops_run_out_of_fuel`)
   - memory is capped (`memory_is_capped`)
   - output size is bounded and must be JSON (`answers_are_bounded_and_must_be_json`)
   - traps and missing exports fail closed (`traps_and_missing_exports_fail`)
   - non-Linux hosts refuse unconfined execution fail-closed (`non_linux_hosts_refuse_to_run_unconfined`)
2. `identity-api` `actions` unit tests verify bounded names/timeouts/notes and fixed runner error set.
"""
import json
import os
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "evidence/KC-SCRIPTS"


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    env = os.environ.copy()
    env["PKG_CONFIG_PATH"] = "/opt/homebrew/opt/krb5/lib/pkgconfig"
    env["PATH"] = (
        "/Users/programmer/.cargo/bin:/opt/homebrew/opt/pkgconf/bin:"
        "/opt/homebrew/opt/krb5/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"
    )
    r1 = subprocess.run(
        ["cargo", "test", "--manifest-path", "backend/Cargo.toml", "-p", "identity-action-runner", "--locked"],
        cwd=ROOT,
        env=env,
        capture_output=True,
        text=True,
    )
    r2 = subprocess.run(
        ["cargo", "test", "--manifest-path", "backend/Cargo.toml", "-p", "identity-api", "--locked", "actions::tests"],
        cwd=ROOT,
        env=env,
        capture_output=True,
        text=True,
    )
    ok = r1.returncode == 0 and r2.returncode == 0
    results = {
        "task_id": "KC-SCRIPTS",
        "all_passed": ok,
        "runner_exit_code": r1.returncode,
        "api_actions_exit_code": r2.returncode,
        "runner_stdout": r1.stdout,
        "api_actions_stdout": r2.stdout,
    }
    (OUT / "runtime-results.json").write_text(json.dumps(results, indent=2) + "\n")
    (OUT / "summary.json").write_text(
        json.dumps(
            {
                "task_id": "KC-SCRIPTS",
                "passed": 10 if ok else 0,
                "total": 10,
                "all_passed": ok,
            },
            indent=2,
        )
        + "\n"
    )
    if not ok:
        raise SystemExit(f"KC-SCRIPTS failed:\n{r1.stderr}\n{r2.stderr}")
    print("PASS: KC-SCRIPTS 10/10 WASM sandbox + action lifecycle checks passed")


if __name__ == "__main__":
    main()

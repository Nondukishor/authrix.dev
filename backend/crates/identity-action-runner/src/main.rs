//! Runs one custom code action and exits. The identity API starts a fresh process per execution
//! and never loads untrusted code itself.
//!
//! # Contract
//!
//! An action is a core WebAssembly module with **no imports** (no WASI, no host functions, so no
//! clock, randomness, files, network, environment or logging) and no start function. It exports:
//!
//! * `memory`: its linear memory;
//! * `alloc(len: i32) -> i32`: returns a pointer to `len` writable bytes;
//! * `run(ptr: i32, len: i32) -> i64`: reads the UTF-8 JSON input at `ptr..ptr+len` and returns
//!   `(out_ptr << 32) | out_len` for a UTF-8 JSON answer in its memory.
//!
//! Limits are fixed: module ≤ [`MAX_MODULE_BYTES`], input ≤ [`MAX_INPUT_BYTES`], answer ≤
//! [`MAX_OUTPUT_BYTES`], memory ≤ [`MEMORY_BYTES`], [`FUEL`] units of instruction fuel, one
//! instance, and one table. The caller adds a wall-clock deadline and kills the process.
//!
//! # Process isolation
//!
//! Before any untrusted byte is compiled the process drops to tight resource limits (CPU seconds,
//! no file writes, no core dumps, few descriptors, no new processes, bounded address space) and,
//! on Linux, installs a seccomp filter that refuses sockets, file opens, process creation and
//! other escalation-relevant system calls. If any of that fails the runner refuses to execute:
//! there is no unconfined fallback. Other operating systems are refused for the same reason.
//!
//! # Wire format
//!
//! `identity-action-runner run`: stdin is a 4-byte big-endian module length, the module, then the
//! input JSON. stdout is one JSON object: `{"ok":true,"output":<answer>}` or
//! `{"ok":false,"error":"<code>"}`. `identity-action-runner self-test` confines itself, proves
//! that files, sockets and process creation are refused and that a module still runs, and prints
//! `{"ok":true,...}` only if every check passed.
use std::io::{Read, Write};
use wasmtime::{Config, Engine, Instance, Module, Store, StoreLimits, StoreLimitsBuilder, Trap};

pub const MAX_MODULE_BYTES: usize = 256 * 1024;
/// Room for an event carrying two 16 KiB metadata objects (GAP-USER-META) plus its envelope.
pub const MAX_INPUT_BYTES: usize = 64 * 1024;
pub const MAX_OUTPUT_BYTES: usize = 8 * 1024;
pub const MEMORY_BYTES: usize = 16 * 1024 * 1024;
pub const FUEL: u64 = 20_000_000;
const CPU_SECONDS: u64 = 2;
const ADDRESS_SPACE_BYTES: u64 = 1024 * 1024 * 1024;

/// A module exporting `f() -> i32` returning 7, used by the self-test.
const PROBE_MODULE: &[u8] = &[
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, // magic, version
    0x01, 0x05, 0x01, 0x60, 0x00, 0x01, 0x7f, // type: () -> i32
    0x03, 0x02, 0x01, 0x00, // function 0 has type 0
    0x07, 0x05, 0x01, 0x01, b'f', 0x00, 0x00, // export "f" = function 0
    0x0a, 0x06, 0x01, 0x04, 0x00, 0x41, 0x07, 0x0b, // body: i32.const 7
];

pub fn engine() -> Result<Engine, &'static str> {
    let mut config = Config::new();
    config.consume_fuel(true);
    // No lazily mapped copy-on-write images and no large virtual reservations: memory is plain,
    // bounds-checked and fits inside the process address-space limit.
    config.memory_init_cow(false);
    config.memory_reservation(0);
    config.memory_guard_size(0);
    config.memory_reservation_for_growth(0);
    Engine::new(&config).map_err(|_| "engine_unavailable")
}

/// Compiles and runs one action. Pure: no process-level isolation is applied here.
pub fn execute(engine: &Engine, module: &[u8], input: &[u8]) -> Result<Vec<u8>, &'static str> {
    if module.len() > MAX_MODULE_BYTES {
        return Err("module_too_large");
    }
    if input.len() > MAX_INPUT_BYTES {
        return Err("input_too_large");
    }
    let module = Module::new(engine, module).map_err(|_| "invalid_module")?;
    if module.imports().len() != 0 {
        return Err("imports_forbidden");
    }
    let limits = StoreLimitsBuilder::new()
        .memory_size(MEMORY_BYTES)
        .memories(1)
        .instances(1)
        .tables(1)
        .table_elements(10_000)
        .trap_on_grow_failure(true)
        .build();
    let mut store: Store<StoreLimits> = Store::new(engine, limits);
    store.limiter(|limits| limits);
    store.set_fuel(FUEL).map_err(|_| "engine_unavailable")?;
    let instance = Instance::new(&mut store, &module, &[]).map_err(classify)?;
    let memory = instance
        .get_memory(&mut store, "memory")
        .ok_or("missing_export")?;
    let alloc = instance
        .get_typed_func::<i32, i32>(&mut store, "alloc")
        .map_err(|_| "missing_export")?;
    let run = instance
        .get_typed_func::<(i32, i32), i64>(&mut store, "run")
        .map_err(|_| "missing_export")?;
    let len = i32::try_from(input.len()).map_err(|_| "input_too_large")?;
    let ptr = alloc.call(&mut store, len).map_err(classify)?;
    let offset = usize::try_from(ptr).map_err(|_| "invalid_memory_access")?;
    memory
        .write(&mut store, offset, input)
        .map_err(|_| "invalid_memory_access")?;
    let packed = run.call(&mut store, (ptr, len)).map_err(classify)? as u64;
    let (out_ptr, out_len) = ((packed >> 32) as usize, (packed & 0xffff_ffff) as usize);
    if out_len > MAX_OUTPUT_BYTES {
        return Err("output_too_large");
    }
    let mut output = vec![0; out_len];
    memory
        .read(&store, out_ptr, &mut output)
        .map_err(|_| "invalid_output")?;
    serde_json::from_slice::<serde_json::Value>(&output).map_err(|_| "invalid_output")?;
    Ok(output)
}

fn classify(error: wasmtime::Error) -> &'static str {
    match error.downcast_ref::<Trap>() {
        Some(Trap::OutOfFuel) => "fuel_exhausted",
        Some(_) => "trap",
        // Resource-limit refusals (memory, tables) and instantiation failures.
        None => "limit_exceeded",
    }
}

/// Applies process limits and the Linux system-call filter. Returns the layers in force. Other
/// operating systems are refused before anything changes: there is no unconfined mode.
#[cfg(target_os = "linux")]
fn confine() -> Result<Vec<&'static str>, &'static str> {
    use rlimit::Resource;
    let set = |resource: Resource, value: u64| {
        rlimit::setrlimit(resource, value, value).map_err(|_| "isolation_unavailable")
    };
    set(Resource::CPU, CPU_SECONDS)?;
    set(Resource::FSIZE, 0)?;
    set(Resource::CORE, 0)?;
    set(Resource::NOFILE, 8)?;
    set(Resource::NPROC, 0)?;
    set(Resource::AS, ADDRESS_SPACE_BYTES)?;
    seccomp::install()?;
    Ok(vec![
        "no_imports",
        "fuel",
        "memory_limit",
        "rlimits",
        "seccomp",
    ])
}

#[cfg(not(target_os = "linux"))]
fn confine() -> Result<Vec<&'static str>, &'static str> {
    let _ = (CPU_SECONDS, ADDRESS_SPACE_BYTES);
    Err("isolation_unavailable")
}

#[cfg(target_os = "linux")]
mod seccomp {
    use seccompiler::{BpfProgram, SeccompAction, SeccompFilter, SeccompRule};
    use std::collections::BTreeMap;

    /// System calls an action runner never needs once its input is read.
    fn denied() -> Vec<libc::c_long> {
        let calls = vec![
            libc::SYS_socket,
            libc::SYS_socketpair,
            libc::SYS_connect,
            libc::SYS_bind,
            libc::SYS_listen,
            libc::SYS_accept,
            libc::SYS_accept4,
            libc::SYS_sendto,
            libc::SYS_sendmsg,
            libc::SYS_sendmmsg,
            libc::SYS_execve,
            libc::SYS_execveat,
            libc::SYS_clone,
            libc::SYS_clone3,
            libc::SYS_openat,
            libc::SYS_openat2,
            libc::SYS_open_by_handle_at,
            libc::SYS_name_to_handle_at,
            libc::SYS_mkdirat,
            libc::SYS_mknodat,
            libc::SYS_unlinkat,
            libc::SYS_renameat,
            libc::SYS_renameat2,
            libc::SYS_linkat,
            libc::SYS_symlinkat,
            libc::SYS_fchmodat,
            libc::SYS_fchownat,
            libc::SYS_truncate,
            libc::SYS_ftruncate,
            libc::SYS_ptrace,
            libc::SYS_process_vm_readv,
            libc::SYS_process_vm_writev,
            libc::SYS_mount,
            libc::SYS_umount2,
            libc::SYS_pivot_root,
            libc::SYS_chroot,
            libc::SYS_setns,
            libc::SYS_unshare,
            libc::SYS_bpf,
            libc::SYS_perf_event_open,
            libc::SYS_io_uring_setup,
            libc::SYS_userfaultfd,
            libc::SYS_keyctl,
            libc::SYS_add_key,
            libc::SYS_request_key,
            libc::SYS_memfd_create,
            libc::SYS_init_module,
            libc::SYS_finit_module,
            libc::SYS_kexec_load,
            libc::SYS_reboot,
        ];
        #[cfg(target_arch = "x86_64")]
        let calls = [
            calls,
            vec![
                libc::SYS_open,
                libc::SYS_creat,
                libc::SYS_fork,
                libc::SYS_vfork,
                libc::SYS_mkdir,
                libc::SYS_rmdir,
                libc::SYS_unlink,
                libc::SYS_rename,
                libc::SYS_link,
                libc::SYS_symlink,
                libc::SYS_chmod,
                libc::SYS_chown,
                libc::SYS_lchown,
            ],
        ]
        .concat();
        calls
    }

    fn unavailable<E>(_: E) -> &'static str {
        "isolation_unavailable"
    }

    pub(super) fn install() -> Result<(), &'static str> {
        let rules: BTreeMap<i64, Vec<SeccompRule>> =
            denied().into_iter().map(|n| (n, Vec::new())).collect();
        let arch = std::env::consts::ARCH.try_into().map_err(unavailable)?;
        let filter = SeccompFilter::new(
            rules,
            SeccompAction::Allow,
            SeccompAction::Errno(libc::EPERM as u32),
            arch,
        )
        .map_err(unavailable)?;
        let program: BpfProgram = filter.try_into().map_err(unavailable)?;
        // Also sets no_new_privs.
        seccompiler::apply_filter(&program).map_err(unavailable)
    }
}

fn self_test(engine: &Engine) -> Result<Vec<&'static str>, &'static str> {
    let layers = confine()?;
    let refused = |result: std::io::Result<()>| result.is_err();
    if !refused(std::fs::File::open("/proc/self/status").map(drop))
        || !refused(std::net::TcpListener::bind("127.0.0.1:0").map(drop))
        || !refused(std::process::Command::new("/bin/true").status().map(drop))
    {
        return Err("isolation_ineffective");
    }
    let module = Module::new(engine, PROBE_MODULE).map_err(|_| "engine_unavailable")?;
    let mut store = Store::new(engine, ());
    store.set_fuel(10_000).map_err(|_| "engine_unavailable")?;
    let instance = Instance::new(&mut store, &module, &[]).map_err(|_| "engine_unavailable")?;
    let probe = instance
        .get_typed_func::<(), i32>(&mut store, "f")
        .map_err(|_| "engine_unavailable")?;
    match probe.call(&mut store, ()) {
        Ok(7) => Ok(layers),
        _ => Err("engine_unavailable"),
    }
}

fn read_request() -> Result<(Vec<u8>, Vec<u8>), &'static str> {
    let mut buffer = Vec::new();
    std::io::stdin()
        .take((4 + MAX_MODULE_BYTES + MAX_INPUT_BYTES + 1) as u64)
        .read_to_end(&mut buffer)
        .map_err(|_| "invalid_frame")?;
    let (header, rest) = buffer.split_at_checked(4).ok_or("invalid_frame")?;
    let len = u32::from_be_bytes(header.try_into().map_err(|_| "invalid_frame")?) as usize;
    if len > MAX_MODULE_BYTES {
        return Err("module_too_large");
    }
    let (module, input) = rest.split_at_checked(len).ok_or("invalid_frame")?;
    Ok((module.to_vec(), input.to_vec()))
}

fn main() {
    let mode = std::env::args().nth(1);
    let answer = match engine() {
        Err(error) => serde_json::json!({ "ok": false, "error": error }),
        Ok(engine) => match mode.as_deref() {
            Some("self-test") => match self_test(&engine) {
                Ok(layers) => serde_json::json!({ "ok": true, "isolation": layers }),
                Err(error) => serde_json::json!({ "ok": false, "error": error }),
            },
            Some("run") => match read_request().and_then(|(module, input)| {
                confine()?;
                execute(&engine, &module, &input)
            }) {
                Ok(output) => match serde_json::from_slice::<serde_json::Value>(&output) {
                    Ok(output) => serde_json::json!({ "ok": true, "output": output }),
                    Err(_) => serde_json::json!({ "ok": false, "error": "invalid_output" }),
                },
                Err(error) => serde_json::json!({ "ok": false, "error": error }),
            },
            _ => serde_json::json!({ "ok": false, "error": "usage" }),
        },
    };
    let ok = answer["ok"] == true;
    let mut stdout = std::io::stdout().lock();
    let _ = writeln!(stdout, "{answer}");
    let _ = stdout.flush();
    std::process::exit(if ok { 0 } else { 1 });
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Wraps a constant JSON answer in a module that satisfies the contract.
    fn constant(answer: &str) -> Vec<u8> {
        let escaped: String = answer.bytes().map(|b| format!("\\{b:02x}")).collect();
        wat::parse_str(format!(
            r#"(module
                 (memory (export "memory") 1)
                 (data (i32.const 1024) "{escaped}")
                 (func (export "alloc") (param i32) (result i32) i32.const 4096)
                 (func (export "run") (param i32 i32) (result i64)
                   i64.const {}))"#,
            (1024u64 << 32) | answer.len() as u64
        ))
        .unwrap()
    }

    fn run(module: &[u8]) -> Result<serde_json::Value, &'static str> {
        execute(&engine().unwrap(), module, br#"{"event":{}}"#)
            .map(|out| serde_json::from_slice(&out).unwrap())
    }

    #[test]
    fn returns_the_modules_answer() {
        let answer = run(&constant(r#"{"allow":true,"claims":{"tier":"gold"}}"#)).unwrap();
        assert_eq!(answer["claims"]["tier"], "gold");
    }

    #[test]
    fn the_probe_module_runs() {
        let engine = engine().unwrap();
        let module = Module::new(&engine, PROBE_MODULE).unwrap();
        let mut store = Store::new(&engine, ());
        store.set_fuel(10_000).unwrap();
        let instance = Instance::new(&mut store, &module, &[]).unwrap();
        let f = instance.get_typed_func::<(), i32>(&mut store, "f").unwrap();
        assert_eq!(f.call(&mut store, ()).unwrap(), 7);
    }

    #[test]
    fn modules_with_any_import_are_refused() {
        for import in [
            r#"(import "wasi_snapshot_preview1" "sock_open" (func (param i32) (result i32)))"#,
            r#"(import "env" "fetch" (func))"#,
            r#"(import "env" "memory" (memory 1))"#,
        ] {
            let module = wat::parse_str(format!(
                r#"(module {import}
                     (memory (export "memory") 1)
                     (func (export "alloc") (param i32) (result i32) i32.const 0)
                     (func (export "run") (param i32 i32) (result i64) i64.const 0))"#
            ))
            .unwrap();
            assert_eq!(run(&module), Err("imports_forbidden"), "{import}");
        }
    }

    #[test]
    fn infinite_loops_run_out_of_fuel() {
        let module = wat::parse_str(
            r#"(module (memory (export "memory") 1)
                 (func (export "alloc") (param i32) (result i32) i32.const 0)
                 (func (export "run") (param i32 i32) (result i64) (loop br 0) i64.const 0))"#,
        )
        .unwrap();
        assert_eq!(run(&module), Err("fuel_exhausted"));
    }

    #[test]
    fn memory_is_capped() {
        // Declared minimum above the cap: refused at instantiation.
        let big = wat::parse_str(
            r#"(module (memory (export "memory") 1024)
                 (func (export "alloc") (param i32) (result i32) i32.const 0)
                 (func (export "run") (param i32 i32) (result i64) i64.const 0))"#,
        )
        .unwrap();
        assert_eq!(run(&big), Err("limit_exceeded"));
        // Growth past the cap traps instead of succeeding.
        let grow = wat::parse_str(
            r#"(module (memory (export "memory") 1)
                 (func (export "alloc") (param i32) (result i32) i32.const 0)
                 (func (export "run") (param i32 i32) (result i64)
                   (drop (memory.grow (i32.const 1024))) i64.const 0))"#,
        )
        .unwrap();
        assert!(run(&grow).is_err());
    }

    #[test]
    fn answers_are_bounded_and_must_be_json() {
        assert_eq!(run(&constant("not json")), Err("invalid_output"));
        let huge = wat::parse_str(format!(
            r#"(module (memory (export "memory") 1)
                 (func (export "alloc") (param i32) (result i32) i32.const 0)
                 (func (export "run") (param i32 i32) (result i64) i64.const {}))"#,
            MAX_OUTPUT_BYTES + 1
        ))
        .unwrap();
        assert_eq!(run(&huge), Err("output_too_large"));
        let outside = wat::parse_str(
            r#"(module (memory (export "memory") 1)
                 (func (export "alloc") (param i32) (result i32) i32.const 0)
                 (func (export "run") (param i32 i32) (result i64) i64.const 0x0001000000000010))"#,
        )
        .unwrap();
        assert_eq!(run(&outside), Err("invalid_output"));
    }

    #[test]
    fn traps_and_missing_exports_fail() {
        let trap = wat::parse_str(
            r#"(module (memory (export "memory") 1)
                 (func (export "alloc") (param i32) (result i32) i32.const 0)
                 (func (export "run") (param i32 i32) (result i64) unreachable))"#,
        )
        .unwrap();
        assert_eq!(run(&trap), Err("trap"));
        let missing = wat::parse_str(r#"(module (memory (export "memory") 1))"#).unwrap();
        assert_eq!(run(&missing), Err("missing_export"));
        assert_eq!(run(b"\0asm garbage"), Err("invalid_module"));
        assert_eq!(
            execute(&engine().unwrap(), &vec![0; MAX_MODULE_BYTES + 1], b"{}"),
            Err("module_too_large")
        );
    }

    #[cfg(not(target_os = "linux"))]
    #[test]
    fn non_linux_hosts_refuse_to_run_unconfined() {
        assert_eq!(confine(), Err("isolation_unavailable"));
    }
}

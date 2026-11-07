//! Test client: print one SPNEGO token for the principal in the default credential cache.
//! `kerberos_probe [--no-mutual] HTTP/host@REALM`. Does not contact the identity API.
use std::env;
use std::process::ExitCode;

use base64::{Engine, engine::general_purpose::STANDARD};
use libgssapi::{
    context::{ClientCtx, CtxFlags},
    credential::{Cred, CredUsage},
    name::Name,
    oid::{GSS_MECH_SPNEGO, GSS_NT_KRB5_PRINCIPAL},
};

fn main() -> ExitCode {
    let mut mutual = true;
    let mut service = None;
    for arg in env::args().skip(1) {
        if arg == "--no-mutual" {
            mutual = false;
        } else if service.is_none() {
            service = Some(arg);
        } else {
            eprintln!("usage: kerberos_probe [--no-mutual] SERVICE/host@REALM");
            return ExitCode::from(2);
        }
    }
    let Some(service) = service else {
        eprintln!("usage: kerberos_probe [--no-mutual] SERVICE/host@REALM");
        return ExitCode::from(2);
    };
    let flags = if mutual {
        CtxFlags::GSS_C_MUTUAL_FLAG | CtxFlags::GSS_C_REPLAY_FLAG
    } else {
        CtxFlags::GSS_C_REPLAY_FLAG
    };
    let cred = match Cred::acquire(None, None, CredUsage::Initiate, None) {
        Ok(cred) => cred,
        Err(_) => {
            eprintln!("kerberos probe could not read the credential cache");
            return ExitCode::from(1);
        }
    };
    let target = match Name::new(service.as_bytes(), Some(&GSS_NT_KRB5_PRINCIPAL)) {
        Ok(name) => name,
        Err(_) => {
            eprintln!("kerberos probe could not parse the service principal");
            return ExitCode::from(1);
        }
    };
    let mut ctx = ClientCtx::new(Some(cred), target, flags, Some(&GSS_MECH_SPNEGO));
    match ctx.step(None, None) {
        Ok(Some(token)) if !token.is_empty() => {
            println!("{}", STANDARD.encode(&*token));
            ExitCode::SUCCESS
        }
        _ => {
            eprintln!("kerberos probe could not produce a token");
            ExitCode::from(1)
        }
    }
}

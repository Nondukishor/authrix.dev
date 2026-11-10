//! Outbound HTTP for federation. Every server-side fetch to a provider goes through this client:
//! HTTPS only, no redirects, bounded bodies, and connections only to public IP addresses.
//! Addresses are filtered after DNS resolution, so a public hostname that resolves to an internal
//! address is refused. `FEDERATION_ALLOW_PRIVATE_HOSTS` (comma-separated hostnames, never IP
//! literals) opts specific hosts out for disposable test environments; `FEDERATION_CA_FILE` adds a
//! PEM trust anchor for such environments.
use crate::{ApiError, invalid};
use axum::http::StatusCode;
use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use serde::de::DeserializeOwned;
use std::{
    collections::HashSet,
    env,
    net::{IpAddr, Ipv4Addr},
    sync::Arc,
};

pub(crate) const MAX_BODY: usize = 256 * 1024;

fn public_v4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    !(ip.is_unspecified()
        || ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_documentation()
        || ip.is_multicast()
        || a == 0
        || a >= 240
        || (a == 100 && (64..128).contains(&b))
        || (a == 192 && b == 0 && c == 0)
        || (a == 198 && (18..20).contains(&b)))
}

/// True only for globally routable unicast addresses.
pub(crate) fn is_public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => public_v4(v4),
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return public_v4(v4);
            }
            let s = v6.segments();
            !(v6.is_unspecified()
                || v6.is_loopback()
                || v6.is_multicast()
                || (s[0] & 0xfe00) == 0xfc00
                || (s[0] & 0xffc0) == 0xfe80
                || (s[0] == 0x2001 && s[1] == 0x0db8)
                || (s[0] == 0x0064 && s[1] == 0xff9b))
        }
    }
}

fn private_allowlist() -> HashSet<String> {
    env::var("FEDERATION_ALLOW_PRIVATE_HOSTS")
        .unwrap_or_default()
        .split(',')
        .map(|h| h.trim().to_ascii_lowercase())
        .filter(|h| !h.is_empty() && h.parse::<IpAddr>().is_err())
        .collect()
}

pub(crate) fn private_host_allowed(host: &str) -> bool {
    private_allowlist().contains(&host.to_ascii_lowercase())
}

struct GuardedResolver {
    allow_private: HashSet<String>,
}

impl Resolve for GuardedResolver {
    fn resolve(&self, name: Name) -> Resolving {
        let host = name.as_str().to_ascii_lowercase();
        let allow_private = self.allow_private.contains(&host);
        Box::pin(async move {
            let addrs: Vec<_> = tokio::net::lookup_host((host.as_str(), 0))
                .await?
                .filter(|a| allow_private || is_public(a.ip()))
                .collect();
            if addrs.is_empty() {
                return Err("federation host resolves to no permitted address".into());
            }
            Ok(Box::new(addrs.into_iter()) as Addrs)
        })
    }
}

pub(crate) fn client() -> Result<reqwest::Client, ApiError> {
    let unavailable = || invalid("http client unavailable");
    let mut builder = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .https_only(true)
        .no_proxy()
        .timeout(std::time::Duration::from_secs(8))
        .dns_resolver(Arc::new(GuardedResolver {
            allow_private: private_allowlist(),
        }));
    if let Ok(path) = env::var("FEDERATION_CA_FILE") {
        let pem = std::fs::read(path).map_err(|_| unavailable())?;
        builder = builder
            .add_root_certificate(reqwest::Certificate::from_pem(&pem).map_err(|_| unavailable())?);
    }
    builder.build().map_err(|_| unavailable())
}

/// Accepts only absolute HTTPS URLs without credentials or fragments whose host is a DNS name or
/// a public IP literal. Resolution-time filtering is applied by [`client`].
pub(crate) fn remote_url(u: &str) -> Result<url::Url, ApiError> {
    let url = url::Url::parse(u).map_err(|_| invalid("invalid federation URL"))?;
    let host_ok = match url.host() {
        Some(url::Host::Domain(d)) => !d.is_empty(),
        Some(url::Host::Ipv4(ip)) => is_public(IpAddr::V4(ip)),
        Some(url::Host::Ipv6(ip)) => is_public(IpAddr::V6(ip)),
        None => false,
    };
    if url.scheme() != "https"
        || !host_ok
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
    {
        return Err(invalid("insecure federation URL"));
    }
    Ok(url)
}

/// Reads a JSON body of at most [`MAX_BODY`] bytes from a successful response.
pub(crate) async fn bounded_json<T: DeserializeOwned>(
    resp: reqwest::Response,
    what: &'static str,
) -> Result<T, ApiError> {
    let body = bounded_body(resp, what).await?;
    serde_json::from_slice(&body).map_err(|_| invalid("invalid provider response"))
}

/// Reads a UTF-8 text body of at most [`MAX_BODY`] bytes from a successful response.
pub(crate) async fn bounded_text(
    resp: reqwest::Response,
    what: &'static str,
) -> Result<String, ApiError> {
    String::from_utf8(bounded_body(resp, what).await?)
        .map_err(|_| invalid("invalid provider response"))
}

async fn bounded_body(
    mut resp: reqwest::Response,
    what: &'static str,
) -> Result<Vec<u8>, ApiError> {
    if !resp.status().is_success() {
        return Err((StatusCode::BAD_GATEWAY, format!("provider {what} failure")));
    }
    if resp.content_length().is_some_and(|l| l > MAX_BODY as u64) {
        return Err(invalid("oversized provider response"));
    }
    let mut body = Vec::new();
    while let Some(chunk) = resp.chunk().await.map_err(|_| {
        (
            StatusCode::BAD_GATEWAY,
            format!("provider {what} unavailable"),
        )
    })? {
        body.extend_from_slice(&chunk);
        if body.len() > MAX_BODY {
            return Err(invalid("oversized provider response"));
        }
    }
    Ok(body)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn internal_addresses_are_not_public() {
        for ip in [
            "127.0.0.1",
            "10.1.2.3",
            "172.16.0.1",
            "192.168.1.1",
            "169.254.169.254",
            "100.64.0.1",
            "0.0.0.0",
            "192.0.0.8",
            "198.18.0.1",
            "224.0.0.1",
            "255.255.255.255",
            "::1",
            "::",
            "fc00::1",
            "fd12::1",
            "fe80::1",
            "::ffff:127.0.0.1",
            "::ffff:169.254.169.254",
            "64:ff9b::a00:1",
            "2001:db8::1",
        ] {
            assert!(!is_public(ip.parse().unwrap()), "{ip} must be blocked");
        }
        for ip in ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"] {
            assert!(is_public(ip.parse().unwrap()), "{ip} must be allowed");
        }
    }

    #[test]
    fn remote_urls_reject_unsafe_targets() {
        for u in [
            "http://idp.example.org/",
            "https://127.0.0.1/jwks",
            "https://[::1]/jwks",
            "https://169.254.169.254/latest/meta-data",
            "https://10.0.0.5/token",
            "https://user:pw@idp.example.org/",
            "https://idp.example.org/#frag",
            "file:///etc/passwd",
        ] {
            assert!(remote_url(u).is_err(), "{u} must be rejected");
        }
        assert!(
            remote_url("https://idp.example.org/realms/a/protocol/openid-connect/certs").is_ok()
        );
        assert!(remote_url("https://8.8.8.8/x").is_ok());
    }

    #[tokio::test]
    async fn resolver_refuses_hostnames_resolving_to_internal_addresses() {
        let name = |h: &str| h.parse::<Name>().unwrap();
        let strict = GuardedResolver {
            allow_private: HashSet::new(),
        };
        assert!(strict.resolve(name("localhost")).await.is_err());
        let opted_in = GuardedResolver {
            allow_private: HashSet::from(["localhost".to_string()]),
        };
        assert!(opted_in.resolve(name("localhost")).await.is_ok());
        assert!(opted_in.resolve(name("LOCALHOST")).await.is_ok());
    }

    #[test]
    fn federation_client_does_not_delegate_resolution_to_environment_proxy() {
        const CHILD: &str = "IDENTITY_FEDERATION_PROXY_TEST_CHILD";
        if std::env::var_os(CHILD).is_some() {
            let runtime = tokio::runtime::Runtime::new().unwrap();
            runtime.block_on(async {
                let result = client().unwrap().get("https://localhost/").send().await;
                assert!(result.is_err());
            });
            return;
        }

        use std::io::Write;
        use std::net::TcpListener;
        use std::time::{Duration, Instant};
        let proxy = TcpListener::bind("127.0.0.1:0").unwrap();
        proxy.set_nonblocking(true).unwrap();
        let proxy_url = format!("http://{}", proxy.local_addr().unwrap());
        let mut child = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "federation_net::tests::federation_client_does_not_delegate_resolution_to_environment_proxy"])
            .env(CHILD, "1")
            .env("HTTPS_PROXY", &proxy_url)
            .env("https_proxy", &proxy_url)
            .env("ALL_PROXY", &proxy_url)
            .env("all_proxy", &proxy_url)
            .env("NO_PROXY", "")
            .env("no_proxy", "")
            .env("FEDERATION_ALLOW_PRIVATE_HOSTS", "")
            .env_remove("FEDERATION_CA_FILE")
            .spawn()
            .unwrap();
        let deadline = Instant::now() + Duration::from_secs(12);
        let mut connected = false;
        loop {
            if let Ok((mut stream, _)) = proxy.accept() {
                connected = true;
                let _ = stream.write_all(b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n");
            }
            if let Some(status) = child.try_wait().unwrap() {
                assert!(status.success(), "child test failed");
                break;
            }
            if Instant::now() >= deadline {
                child.kill().unwrap();
                child.wait().unwrap();
                panic!("proxy test timed out");
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(
            !connected,
            "federation request reached the environment proxy"
        );
    }
}

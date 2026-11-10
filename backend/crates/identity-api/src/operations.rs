//! Bounded-cardinality local telemetry. No headers, query values, bodies or identities logged.
use crate::*;
use axum::{
    extract::{MatchedPath, Request},
    http::HeaderValue,
    response::IntoResponse,
};
use std::{
    sync::{
        OnceLock,
        atomic::{AtomicU64, Ordering},
    },
    time::Instant,
};
static START: OnceLock<Instant> = OnceLock::new();
static SUCCESS: AtomicU64 = AtomicU64::new(0);
static DENIED: AtomicU64 = AtomicU64::new(0);
static FAILED: AtomicU64 = AtomicU64::new(0);
static OTHER: AtomicU64 = AtomicU64::new(0);
static MICROS: AtomicU64 = AtomicU64::new(0);

pub(super) async fn observe(request: Request, next: Next) -> Response {
    START.get_or_init(Instant::now);
    let start = Instant::now();
    let id = Uuid::new_v4().to_string();
    let route = request
        .extensions()
        .get::<MatchedPath>()
        .map(|v| v.as_str().to_string())
        .unwrap_or_else(|| "unmatched".into());
    let method = match request.method().as_str() {
        "GET" => "GET",
        "POST" => "POST",
        "PUT" => "PUT",
        "PATCH" => "PATCH",
        "DELETE" => "DELETE",
        "OPTIONS" => "OPTIONS",
        "HEAD" => "HEAD",
        _ => "OTHER",
    };
    let mut response = next.run(request).await;
    let elapsed = start.elapsed().as_micros().min(u64::MAX as u128) as u64;
    MICROS.fetch_add(elapsed, Ordering::Relaxed);
    let counter = if response.status().is_server_error() {
        &FAILED
    } else if response.status().is_client_error() {
        &DENIED
    } else if response.status().is_success() || response.status().is_redirection() {
        &SUCCESS
    } else {
        &OTHER
    };
    counter.fetch_add(1, Ordering::Relaxed);
    if let Ok(value) = HeaderValue::from_str(&id) {
        response.headers_mut().insert("x-request-id", value);
    }
    eprintln!(
        "{}",
        serde_json::json!({"event":"http.request","request_id":id,"route":route,"method":method,"status":response.status().as_u16(),"duration_us":elapsed})
    );
    response
}
const RETENTION_MARGIN: &str = "60 seconds";
fn retention_sql(table: &str) -> String {
    match table {
        "oauth_device_forms"
        | "oauth_device_requests"
        | "oauth_pushed_requests"
        | "oauth_logout_forms"
        | "oauth_dpop_replays"
        | "passwordless_logins" => {
            format!("DELETE FROM {table} WHERE expires_at < now() - interval '{RETENTION_MARGIN}'")
        }
        // Counters older than their 15-minute window carry no information.
        "passwordless_throttle" => {
            "DELETE FROM passwordless_throttle WHERE window_started_at < now() - interval '1 hour'"
                .into()
        }
        _ => unreachable!("retention covers only fixed protocol tables"),
    }
}
pub(super) async fn purge(pool: &PgPool) -> Result<u64, ApiError> {
    let mut removed = 0u64;
    for table in [
        "oauth_device_forms",
        "oauth_device_requests",
        "oauth_pushed_requests",
        "oauth_logout_forms",
        "oauth_dpop_replays",
        "passwordless_logins",
        "passwordless_throttle",
    ] {
        removed += sqlx::query(&retention_sql(table))
            .execute(pool)
            .await
            .map_err(db_error)?
            .rows_affected();
    }
    Ok(removed)
}
pub(super) async fn retain(State(s): State<Shared>) -> Result<Json<serde_json::Value>, ApiError> {
    Ok(Json(serde_json::json!({"removed": purge(&s.pool).await?})))
}
pub(super) async fn metrics() -> impl IntoResponse {
    let uptime = START.get_or_init(Instant::now).elapsed().as_secs_f64();
    let body = format!(
        "# HELP identity_http_requests_total Completed HTTP requests by status class.\n# TYPE identity_http_requests_total counter\nidentity_http_requests_total{{class=\"success\"}} {}\nidentity_http_requests_total{{class=\"denied\"}} {}\nidentity_http_requests_total{{class=\"failed\"}} {}\nidentity_http_requests_total{{class=\"other\"}} {}\n# HELP identity_http_duration_seconds_sum Total completed request duration.\n# TYPE identity_http_duration_seconds_sum counter\nidentity_http_duration_seconds_sum {}\n# HELP identity_process_uptime_seconds Process observation uptime.\n# TYPE identity_process_uptime_seconds gauge\nidentity_process_uptime_seconds {}\n",
        SUCCESS.load(Ordering::Relaxed),
        DENIED.load(Ordering::Relaxed),
        FAILED.load(Ordering::Relaxed),
        OTHER.load(Ordering::Relaxed),
        MICROS.load(Ordering::Relaxed) as f64 / 1_000_000.0,
        uptime
    );
    (
        [
            (
                axum::http::header::CONTENT_TYPE,
                "text/plain; version=0.0.4; charset=utf-8",
            ),
            (axum::http::header::CACHE_CONTROL, "no-store"),
        ],
        body,
    )
}

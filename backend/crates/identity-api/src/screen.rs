//! Interactive browser screens (consent, required actions, device/CIBA approval, ...).
//!
//! Each handler keeps its own authentication, gating and single-use CSRF issuance and then
//! describes the screen once as data. The Next.js app requests it with
//! `Accept: application/json` and renders it with the shared Material UI theme; other clients
//! get a minimal, fully escaped HTML rendering of the same description.
use crate::*;
use axum::{
    http::{HeaderValue, header},
    response::{Html, IntoResponse, Redirect, Response},
};

#[derive(Serialize)]
pub(crate) struct ScreenTheme {
    pub(crate) branding: buyer::LoginBranding,
    pub(crate) messages: serde_json::Value,
    pub(crate) layout: &'static str,
}

#[derive(Serialize)]
pub(crate) struct Screen {
    title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    page_type: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    theme: Option<ScreenTheme>,
    blocks: Vec<Block>,
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum Block {
    Text { text: String },
    Heading { text: String },
    Code { label: String, value: String },
    Link { label: String, href: String },
    Form(Form),
}

#[derive(Serialize)]
pub(crate) struct Form {
    action: String,
    method: &'static str,
    hidden: Vec<(String, String)>,
    fields: Vec<Field>,
    buttons: Vec<Button>,
}

#[derive(Serialize)]
pub(crate) struct Field {
    name: String,
    label: String,
    /// text, password, email, tel, number, date, checkbox or select.
    kind: &'static str,
    required: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    value: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    min_length: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    max_length: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pattern: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    autocomplete: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    input_mode: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    help: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    options: Vec<String>,
}

#[derive(Serialize)]
struct Button {
    label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    name: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    value: Option<&'static str>,
    primary: bool,
    no_validate: bool,
}

impl Screen {
    pub(crate) fn new(title: impl Into<String>) -> Self {
        Self {
            title: title.into(),
            page_type: None,
            theme: None,
            blocks: Vec::new(),
        }
    }
    pub(crate) fn page_type(mut self, kind: &'static str) -> Self {
        self.page_type = Some(kind);
        self
    }
    pub(crate) fn with_theme(mut self, theme: ScreenTheme) -> Self {
        self.theme = Some(theme);
        self
    }
    pub(crate) fn text(mut self, text: impl Into<String>) -> Self {
        self.blocks.push(Block::Text { text: text.into() });
        self
    }
    pub(crate) fn heading(mut self, text: impl Into<String>) -> Self {
        self.blocks.push(Block::Heading { text: text.into() });
        self
    }
    pub(crate) fn code(mut self, label: impl Into<String>, value: impl Into<String>) -> Self {
        self.blocks.push(Block::Code {
            label: label.into(),
            value: value.into(),
        });
        self
    }
    /// `href` must be a same-origin path built by the server.
    pub(crate) fn link(mut self, label: impl Into<String>, href: impl Into<String>) -> Self {
        self.blocks.push(Block::Link {
            label: label.into(),
            href: href.into(),
        });
        self
    }
    pub(crate) fn form(mut self, form: Form) -> Self {
        self.blocks.push(Block::Form(form));
        self
    }
}

impl Form {
    pub(crate) fn post(action: impl Into<String>) -> Self {
        Self {
            action: action.into(),
            method: "post",
            hidden: Vec::new(),
            fields: Vec::new(),
            buttons: Vec::new(),
        }
    }
    pub(crate) fn get(action: impl Into<String>) -> Self {
        Self {
            method: "get",
            ..Self::post(action)
        }
    }
    pub(crate) fn hidden(mut self, name: &str, value: impl Into<String>) -> Self {
        self.hidden.push((name.into(), value.into()));
        self
    }
    pub(crate) fn field(mut self, field: Field) -> Self {
        self.fields.push(field);
        self
    }
    pub(crate) fn fields(mut self, fields: impl IntoIterator<Item = Field>) -> Self {
        self.fields.extend(fields);
        self
    }
    /// The primary submit button.
    pub(crate) fn submit(self, label: impl Into<String>) -> Self {
        self.button(label, None, true, false)
    }
    /// A named decision button; only the first one is styled as primary.
    pub(crate) fn decision(self, label: impl Into<String>, value: &'static str) -> Self {
        let primary = self.buttons.is_empty();
        self.button(label, Some(value), primary, false)
    }
    /// A decision that skips client-side validation (e.g. cancel).
    pub(crate) fn escape(self, label: impl Into<String>, value: &'static str) -> Self {
        self.button(label, Some(value), false, true)
    }
    /// A secondary submit button for a form that only carries hidden fields (e.g. cancel).
    pub(crate) fn secondary(self, label: impl Into<String>) -> Self {
        self.button(label, None, false, true)
    }
    fn button(
        mut self,
        label: impl Into<String>,
        value: Option<&'static str>,
        primary: bool,
        no_validate: bool,
    ) -> Self {
        self.buttons.push(Button {
            label: label.into(),
            name: value.map(|_| "decision"),
            value,
            primary,
            no_validate,
        });
        self
    }
}

impl Field {
    pub(crate) fn new(
        name: impl Into<String>,
        label: impl Into<String>,
        kind: &'static str,
    ) -> Self {
        Self {
            name: name.into(),
            label: label.into(),
            kind,
            required: false,
            value: None,
            min_length: None,
            max_length: None,
            pattern: None,
            autocomplete: None,
            input_mode: None,
            help: None,
            options: Vec::new(),
        }
    }
    pub(crate) fn required(mut self) -> Self {
        self.required = true;
        self
    }
    pub(crate) fn required_if(mut self, required: bool) -> Self {
        self.required = required;
        self
    }
    pub(crate) fn value(mut self, value: impl Into<String>) -> Self {
        self.value = Some(value.into());
        self
    }
    pub(crate) fn length(mut self, min: Option<usize>, max: usize) -> Self {
        self.min_length = min;
        self.max_length = Some(max);
        self
    }
    pub(crate) fn pattern(mut self, pattern: &'static str) -> Self {
        self.pattern = Some(pattern);
        self
    }
    pub(crate) fn autocomplete(mut self, value: &'static str) -> Self {
        self.autocomplete = Some(value);
        self
    }
    pub(crate) fn numeric(mut self) -> Self {
        self.input_mode = Some("numeric");
        self
    }
    pub(crate) fn help(mut self, help: impl Into<String>) -> Self {
        self.help = Some(help.into());
        self
    }
    pub(crate) fn options(mut self, options: Vec<String>) -> Self {
        self.options = options;
        self
    }
}

fn wants_json(headers: &HeaderMap) -> bool {
    headers
        .get(header::ACCEPT)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.contains("application/json"))
}

fn no_store(mut response: Response) -> Response {
    let h = response.headers_mut();
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    h.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    response
}

/// Sends the screen as JSON to the Next.js renderer, otherwise as minimal escaped HTML.
pub(crate) fn respond(headers: &HeaderMap, status: StatusCode, screen: Screen) -> Response {
    if wants_json(headers) {
        return no_store((status, Json(screen)).into_response());
    }
    let mut response = (status, Html(screen.html())).into_response();
    let h = response.headers_mut();
    for (name, value) in [
        // No form-action: browsers apply it to the redirect chain, and an approved protocol
        // decision must continue to the application's registered redirect URI.
        (
            "content-security-policy",
            "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
        ),
        ("x-frame-options", "DENY"),
        ("referrer-policy", "same-origin"),
    ] {
        h.insert(name, HeaderValue::from_static(value));
    }
    no_store(response)
}

pub(crate) fn show(headers: &HeaderMap, screen: Screen) -> Response {
    respond(headers, StatusCode::OK, screen)
}

/// Attaches the realm's active login theme, branding and text overrides to a screen.
pub(crate) async fn themed(
    s: &AppState,
    tenant: Uuid,
    realm: Uuid,
    return_to: &str,
    screen: Screen,
) -> Result<Screen, ApiError> {
    let (branding, _, messages) =
        match buyer::resolve_login_branding(s, tenant, realm, return_to).await {
            Ok(resolved) => resolved,
            Err(_) => buyer::resolve_login_branding(s, tenant, realm, "").await?,
        };
    let layout = themes::layout_of(s, tenant, realm).await?;
    Ok(screen.with_theme(ScreenTheme {
        branding,
        messages,
        layout,
    }))
}

/// Navigation decided by the server. The Next.js renderer receives the same-origin target as
/// data because a fetch cannot expose a redirect's Location.
pub(crate) fn redirect(headers: &HeaderMap, to: &str) -> Response {
    if wants_json(headers) {
        return no_store(Json(serde_json::json!({ "redirect": to })).into_response());
    }
    Redirect::to(to).into_response()
}

impl Screen {
    pub(crate) fn html(&self) -> String {
        let esc = browser::esc;
        let mut body = String::new();
        for block in &self.blocks {
            match block {
                Block::Text { text } => body.push_str(&format!("<p>{}</p>", esc(text))),
                Block::Heading { text } => body.push_str(&format!("<h2>{}</h2>", esc(text))),
                Block::Code { label, value } => body.push_str(&format!(
                    "<p>{}: <code>{}</code></p>",
                    esc(label),
                    esc(value)
                )),
                Block::Link { label, href } => body.push_str(&format!(
                    "<p><a href='{}'>{}</a></p>",
                    esc(href),
                    esc(label)
                )),
                Block::Form(form) => body.push_str(&form.html()),
            }
        }
        let page_attr = self
            .page_type
            .map(|kind| format!(" data-kc-page='{}'", esc(kind)))
            .unwrap_or_default();
        format!(
            "<!doctype html><html lang='en'><head><meta charset='utf-8'><meta name='referrer' content='same-origin'><meta name='viewport' content='width=device-width,initial-scale=1'><title>{t}</title></head><body><main class='pf-v5-c-login kc-login'{page_attr}><h1>{t}</h1>{body}</main></body></html>",
            t = esc(&self.title)
        )
    }
}

impl Form {
    fn html(&self) -> String {
        let esc = browser::esc;
        let mut html = format!(
            "<form method='{}' action='{}'>",
            self.method,
            esc(&self.action)
        );
        for (name, value) in &self.hidden {
            html.push_str(&format!(
                "<input type='hidden' name='{}' value='{}'>",
                esc(name),
                esc(value)
            ));
        }
        for f in &self.fields {
            let mut attrs = format!("name='{}'", esc(&f.name));
            if f.required {
                attrs.push_str(" required");
            }
            if let Some(v) = f.min_length {
                attrs.push_str(&format!(" minlength='{v}'"));
            }
            if let Some(v) = f.max_length {
                attrs.push_str(&format!(" maxlength='{v}'"));
            }
            if let Some(v) = f.pattern {
                attrs.push_str(&format!(" pattern='{}'", esc(v)));
            }
            if let Some(v) = f.autocomplete {
                attrs.push_str(&format!(" autocomplete='{v}'"));
            }
            if let Some(v) = f.input_mode {
                attrs.push_str(&format!(" inputmode='{v}'"));
            }
            let label = esc(&f.label);
            html.push_str(&match f.kind {
                "checkbox" => format!("<label><input type='checkbox' value='on' {attrs}> {label}</label>"),
                "select" => {
                    let options: String = f
                        .options
                        .iter()
                        .map(|o| format!("<option value='{0}'>{0}</option>", esc(o)))
                        .collect();
                    format!("<label>{label} <select {attrs}><option value=''></option>{options}</select></label>")
                }
                kind => {
                    if kind == "number" {
                        attrs.push_str(" step='any'");
                    }
                    let value = f
                        .value
                        .as_deref()
                        .map(|v| format!(" value='{}'", esc(v)))
                        .unwrap_or_default();
                    format!("<label>{label} <input type='{kind}' {attrs}{value}></label>")
                }
            });
            if let Some(help) = &f.help {
                html.push_str(&format!("<p>{}</p>", esc(help)));
            }
        }
        for b in &self.buttons {
            let mut attrs = String::new();
            if let (Some(name), Some(value)) = (b.name, b.value) {
                attrs.push_str(&format!(" name='{name}' value='{value}'"));
            }
            if b.no_validate {
                attrs.push_str(" formnovalidate");
            }
            html.push_str(&format!(
                "<button type='submit'{attrs}>{}</button>",
                esc(&b.label)
            ));
        }
        html.push_str("</form>");
        html
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Screen {
        Screen::new("Authorize <app>")
            .text("Requested scope: openid")
            .form(
                Form::post("/browser/consent")
                    .hidden("csrf", "abc'")
                    .field(
                        Field::new("email", "Email", "email")
                            .required()
                            .value("a'b"),
                    )
                    .decision("Approve", "approve")
                    .decision("Deny", "deny"),
            )
    }

    #[test]
    fn html_rendering_escapes_server_and_owner_text() {
        let html = sample().html();
        assert!(html.contains("<h1>Authorize &lt;app&gt;</h1>"));
        assert!(html.contains("<input type='hidden' name='csrf' value='abc&#39;'>"));
        assert!(html.contains("value='a&#39;b'"));
        assert!(!html.contains("<app>"));
    }

    #[test]
    fn json_and_html_follow_accept_header() {
        let mut headers = HeaderMap::new();
        let html = show(&headers, sample());
        assert!(
            html.headers()["content-type"]
                .to_str()
                .unwrap()
                .starts_with("text/html")
        );
        assert_eq!(html.headers()["cache-control"], "no-store");
        headers.insert(header::ACCEPT, HeaderValue::from_static("application/json"));
        let json = show(&headers, sample());
        assert!(
            json.headers()["content-type"]
                .to_str()
                .unwrap()
                .starts_with("application/json")
        );
        assert_eq!(json.headers()["cache-control"], "no-store");
        let value = serde_json::to_value(sample()).unwrap();
        assert_eq!(value["blocks"][1]["kind"], "form");
        assert_eq!(value["blocks"][1]["buttons"][0]["primary"], true);
        assert_eq!(value["blocks"][1]["buttons"][1]["primary"], false);
        let redirect = redirect(&headers, "/browser/login");
        assert_eq!(redirect.status(), StatusCode::OK);
    }
}

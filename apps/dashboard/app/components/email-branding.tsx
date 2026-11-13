"use client";

import { api } from "@/lib/buyer-api";
import { useText } from "@identity/i18n/text";
import { identityColors } from "@identity/ui/tokens";
import {
  Box,
  Button,
  Checkbox,
  Chip,
  FormControlLabel,
  MenuItem,
  TextField,
} from "@mui/material";
import { useEffect, useState } from "react";

export type EmailProviderKind = "smtp" | "api";

export type EmailProviderView = {
  configured: boolean;
  fallback_available: boolean;
  kind: EmailProviderKind;
  enabled: boolean;
  from_address: string;
  from_name: string | null;
  smtp_url: string | null;
  api_url: string | null;
  has_credential: boolean;
  updated_at: string | null;
};

export type EmailTemplateKind =
  | "verify_email"
  | "reset_password"
  | "welcome"
  | "invite"
  | "mfa";

export type EmailTemplateView = {
  kind: EmailTemplateKind;
  label: string;
  customized: boolean;
  enabled: boolean;
  subject: string;
  intro: string;
  button_label: string;
  closing: string;
  allowed_variables: string[];
  updated_at: string | null;
};

export type EmailTemplatePreview = {
  kind: EmailTemplateKind;
  subject: string;
  text: string;
  html: string;
};

const FALLBACK_TEMPLATES: EmailTemplateView[] = [
  {
    kind: "verify_email",
    label: "Verify email",
    customized: false,
    enabled: true,
    subject: "Verify your email address",
    intro: "Confirm this email address to finish setting up your account.",
    button_label: "Verify email address",
    closing:
      "This single-use link expires in {{expires_minutes}} minutes. Ignore this message if you did not create an account.",
    allowed_variables: ["brand_name", "user_email", "action_url", "expires_minutes"],
    updated_at: null,
  },
  {
    kind: "reset_password",
    label: "Reset password",
    customized: false,
    enabled: true,
    subject: "Reset your password",
    intro: "A password reset was requested for this account.",
    button_label: "Reset password",
    closing:
      "This single-use link expires in {{expires_minutes}} minutes. Ignore this message if you did not request a reset.",
    allowed_variables: ["brand_name", "user_email", "action_url", "expires_minutes"],
    updated_at: null,
  },
  {
    kind: "welcome",
    label: "Welcome email",
    customized: false,
    enabled: false,
    subject: "Welcome to {{brand_name}}",
    intro: "Your email address {{user_email}} is verified and your account is ready.",
    button_label: "Open workspace",
    closing: "Keep this confirmation for your records.",
    allowed_variables: ["brand_name", "user_email", "action_url"],
    updated_at: null,
  },
  {
    kind: "invite",
    label: "Organization invitation",
    customized: false,
    enabled: true,
    subject: "You are invited to join an organization",
    intro: "You have been invited to join {{organization_name}}. Set a password to activate your account.",
    button_label: "Accept invitation and set password",
    closing:
      "This single-use invitation expires in {{expires_days}} days. Ignore this message if you were not expecting it.",
    allowed_variables: [
      "brand_name",
      "user_email",
      "organization_name",
      "action_url",
      "expires_days",
    ],
    updated_at: null,
  },
  {
    kind: "mfa",
    label: "MFA verification code",
    customized: false,
    enabled: true,
    subject: "Your sign-in verification code",
    intro:
      "Use this verification code to finish signing in:\n\n{{code}}\n\nThis code works once and expires in {{expires_minutes}} minutes.",
    button_label: "",
    closing: "Ignore this email if you did not try to sign in.",
    allowed_variables: ["brand_name", "user_email", "code", "expires_minutes"],
    updated_at: null,
  },
];

export function EmailBrandingSection({ realm }: { realm: string }) {
  const tx = useText();
  const [provider, setProvider] = useState<EmailProviderView>({
    configured: false,
    fallback_available: false,
    kind: "smtp",
    enabled: true,
    from_address: "",
    from_name: "",
    smtp_url: "",
    api_url: "",
    has_credential: false,
    updated_at: null,
  });
  const [credentialInput, setCredentialInput] = useState("");
  const [testRecipient, setTestRecipient] = useState("");
  const [providerBusy, setProviderBusy] = useState(false);
  const [providerMessage, setProviderMessage] = useState("");
  const [providerError, setProviderError] = useState("");

  const [templates, setTemplates] = useState<EmailTemplateView[]>(FALLBACK_TEMPLATES);
  const [selectedKind, setSelectedKind] = useState<EmailTemplateKind>("verify_email");
  const [draft, setDraft] = useState<EmailTemplateView>(FALLBACK_TEMPLATES[0]);
  const [preview, setPreview] = useState<EmailTemplatePreview | null>(null);
  const [templateBusy, setTemplateBusy] = useState(false);
  const [templateMessage, setTemplateMessage] = useState("");
  const [templateError, setTemplateError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      api<EmailProviderView>(`/realms/${realm}/buyer-api/email-provider`, {}, controller.signal),
      api<EmailTemplateView[]>(`/realms/${realm}/buyer-api/email-templates`, {}, controller.signal),
    ])
      .then(([loadedProvider, loadedTemplates]) => {
        setProvider({
          ...loadedProvider,
          from_name: loadedProvider.from_name ?? "",
          smtp_url: loadedProvider.smtp_url ?? "",
          api_url: loadedProvider.api_url ?? "",
        });
        if (loadedTemplates.length > 0) {
          setTemplates(loadedTemplates);
          const first = loadedTemplates.find((item) => item.kind === "verify_email") ?? loadedTemplates[0];
          setSelectedKind(first.kind);
          setDraft(first);
        }
      })
      .catch(() => {
        // Keep fallback defaults when email endpoints are not mocked in unrelated UI specs.
      });
    return () => controller.abort();
  }, [realm]);

  const handleSelectTemplate = (kind: EmailTemplateKind) => {
    setSelectedKind(kind);
    const found = templates.find((item) => item.kind === kind) ?? FALLBACK_TEMPLATES[0];
    setDraft(found);
    setPreview(null);
    setTemplateMessage("");
    setTemplateError("");
  };

  const replaceTemplateInList = (updated: EmailTemplateView) => {
    setTemplates((current) => current.map((item) => (item.kind === updated.kind ? updated : item)));
    setDraft(updated);
  };

  return (
    <>
      <Box
        component="section"
        aria-label={tx("Email delivery provider")}
        sx={{
          "& > :not([hidden]) ~ :not([hidden])": { marginTop: 2 },
          borderRadius: "16px",
          borderWidth: "1px",
          borderStyle: "solid",
          borderColor: identityColors.border,
          backgroundColor: identityColors.paper,
          p: 2.5,
          "@media (min-width:600px)": { p: 3 },
          "@media (min-width:1536px)": { gridColumn: "span 2 / span 2" },
        }}
      >
        <div>
          <Box component="h2" sx={{ fontSize: "1.125rem", fontWeight: 600, color: identityColors.ink }}>
            {tx("Email delivery provider")}
          </Box>
          <Box
            component="p"
            sx={{ mt: 0.5, fontSize: "0.875rem", lineHeight: "1.5rem", color: identityColors.muted }}
          >
            {tx(
              "Configure a tenant-scoped SMTP server with mandatory TLS or an HTTPS email delivery API. Credentials are encrypted with AES-256-GCM bound to your tenant and are never returned after saving.",
            )}
          </Box>
        </div>
        <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, alignItems: "center" }}>
          <Chip
            size="small"
            label={
              provider.configured
                ? provider.enabled
                  ? `Custom ${provider.kind.toUpperCase()} provider active`
                  : "Custom provider disabled (using fallback)"
                : provider.fallback_available
                  ? "Using global fallback transport"
                  : "No email provider configured"
            }
          />
          {provider.has_credential ? (
            <Chip size="small" variant="outlined" label={tx("Encrypted credential stored")} />
          ) : null}
        </Box>
        <Box
          component="form"
          sx={{
            display: "grid",
            gap: 1.5,
            "@media (min-width:900px)": { gridTemplateColumns: "repeat(2, minmax(0, 1fr))" },
          }}
          onSubmit={async (event) => {
            event.preventDefault();
            setProviderBusy(true);
            setProviderError("");
            setProviderMessage("");
            try {
              const saved = await api<EmailProviderView>(`/realms/${realm}/buyer-api/email-provider`, {
                method: "PUT",
                body: JSON.stringify({
                  kind: provider.kind,
                  enabled: provider.enabled,
                  from_address: provider.from_address,
                  from_name: provider.from_name || null,
                  smtp_url: provider.kind === "smtp" ? provider.smtp_url : null,
                  api_url: provider.kind === "api" ? provider.api_url : null,
                  credential: credentialInput.trim() ? credentialInput : null,
                }),
              });
              setProvider({
                ...saved,
                from_name: saved.from_name ?? "",
                smtp_url: saved.smtp_url ?? "",
                api_url: saved.api_url ?? "",
              });
              setCredentialInput("");
              setProviderMessage("Email provider saved and audited.");
            } catch (reason) {
              setProviderError(
                reason instanceof Error ? reason.message : "Email provider could not be saved.",
              );
            } finally {
              setProviderBusy(false);
            }
          }}
        >
          <TextField
            select
            label={tx("Email provider type")}
            value={provider.kind}
            onChange={(event) =>
              setProvider({
                ...provider,
                kind: event.target.value as EmailProviderKind,
              })
            }
          >
            <MenuItem value="smtp">{tx("SMTP with mandatory TLS")}</MenuItem>
            <MenuItem value="api">{tx("HTTPS email API")}</MenuItem>
          </TextField>
          <FormControlLabel
            control={
              <Checkbox
                checked={provider.enabled}
                onChange={(event) => setProvider({ ...provider, enabled: event.target.checked })}
              />
            }
            label={tx("Enable custom email provider")}
          />
          <TextField
            required
            label={tx("Sender email address")}
            placeholder="no-reply@example.com"
            value={provider.from_address}
            onChange={(event) => setProvider({ ...provider, from_address: event.target.value })}
          />
          <TextField
            label={tx("Sender display name")}
            placeholder="Northstar Identity"
            value={provider.from_name ?? ""}
            onChange={(event) => setProvider({ ...provider, from_name: event.target.value })}
          />
          {provider.kind === "smtp" ? (
            <TextField
              required
              label={tx("SMTP TLS URL")}
              placeholder="smtps://mailer@smtp.example.com:465"
              helperText={tx("Requires smtps:// or smtp://...?tls=required. Do not embed passwords in the URL.")}
              value={provider.smtp_url ?? ""}
              onChange={(event) => setProvider({ ...provider, smtp_url: event.target.value })}
            />
          ) : (
            <TextField
              required
              label={tx("Email API HTTPS endpoint")}
              placeholder="https://api.mail.example.com/v1/send"
              helperText={tx("Must use HTTPS on a public host.")}
              value={provider.api_url ?? ""}
              onChange={(event) => setProvider({ ...provider, api_url: event.target.value })}
            />
          )}
          <TextField
            type="password"
            label={
              provider.kind === "smtp"
                ? tx("SMTP password")
                : tx("Email API bearer token")
            }
            helperText={
              provider.has_credential
                ? tx("Leave blank to keep the existing encrypted credential.")
                : tx("Encrypted at rest with AES-256-GCM.")
            }
            value={credentialInput}
            onChange={(event) => setCredentialInput(event.target.value)}
          />
          <Box
            sx={{
              display: "flex",
              flexWrap: "wrap",
              gap: 1.5,
              alignItems: "center",
              "@media (min-width:900px)": { gridColumn: "span 2 / span 2" },
            }}
          >
            <Button disabled={providerBusy} type="submit" variant="text">
              {tx("Save email provider")}
            </Button>
            {provider.configured ? (
              <Button
                disabled={providerBusy}
                type="button"
                variant="text"
                onClick={async () => {
                  setProviderBusy(true);
                  setProviderError("");
                  setProviderMessage("");
                  try {
                    await api(`/realms/${realm}/buyer-api/email-provider`, { method: "DELETE" });
                    setProvider((current) => ({
                      ...current,
                      configured: false,
                      from_address: "",
                      from_name: "",
                      smtp_url: "",
                      api_url: "",
                      has_credential: false,
                      updated_at: null,
                    }));
                    setCredentialInput("");
                    setProviderMessage("Custom email provider removed.");
                  } catch (reason) {
                    setProviderError(
                      reason instanceof Error ? reason.message : "Provider could not be removed.",
                    );
                  } finally {
                    setProviderBusy(false);
                  }
                }}
              >
                {tx("Remove custom provider")}
              </Button>
            ) : null}
          </Box>
        </Box>
        <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1.5, alignItems: "center" }}>
          <TextField
            label={tx("Test recipient email")}
            placeholder="owner@example.com"
            sx={{ minWidth: 260 }}
            value={testRecipient}
            onChange={(event) => setTestRecipient(event.target.value)}
          />
          <Button
            disabled={providerBusy || !testRecipient.trim()}
            type="button"
            variant="outlined"
            onClick={async () => {
              setProviderBusy(true);
              setProviderError("");
              setProviderMessage("");
              try {
                await api(`/realms/${realm}/buyer-api/email-provider/test`, {
                  method: "POST",
                  body: JSON.stringify({ to: testRecipient.trim() }),
                });
                setProviderMessage(`Test email sent to ${testRecipient.trim()}.`);
              } catch (reason) {
                setProviderError(
                  reason instanceof Error ? reason.message : "Provider test email failed.",
                );
              } finally {
                setProviderBusy(false);
              }
            }}
          >
            {tx("Send provider test")}
          </Button>
        </Box>
        {providerMessage ? (
          <Box component="p" role="status" sx={{ fontSize: "0.875rem", color: identityColors.success }}>
            {providerMessage}
          </Box>
        ) : null}
        {providerError ? (
          <Box component="p" role="alert" sx={{ fontSize: "0.875rem", color: identityColors.error }}>
            {providerError}
          </Box>
        ) : null}
      </Box>

      <Box
        component="section"
        aria-label={tx("Email templates")}
        sx={{
          "& > :not([hidden]) ~ :not([hidden])": { marginTop: 2 },
          borderRadius: "16px",
          borderWidth: "1px",
          borderStyle: "solid",
          borderColor: identityColors.border,
          backgroundColor: identityColors.paper,
          p: 2.5,
          "@media (min-width:600px)": { p: 3 },
          "@media (min-width:1536px)": { gridColumn: "span 2 / span 2" },
        }}
      >
        <div>
          <Box component="h2" sx={{ fontSize: "1.125rem", fontWeight: 600, color: identityColors.ink }}>
            {tx("Email templates")}
          </Box>
          <Box
            component="p"
            sx={{ mt: 0.5, fontSize: "0.875rem", lineHeight: "1.5rem", color: identityColors.muted }}
          >
            {tx(
              "Customize transactional email copy using allowlisted {{variable}} placeholders. Raw HTML tags and executable template expressions are rejected, and all interpolated values are HTML-escaped.",
            )}
          </Box>
        </div>
        <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1.5, alignItems: "center" }}>
          <TextField
            select
            label={tx("Email template")}
            sx={{ minWidth: 260 }}
            value={selectedKind}
            onChange={(event) => handleSelectTemplate(event.target.value as EmailTemplateKind)}
          >
            {templates.map((item) => (
              <MenuItem key={item.kind} value={item.kind}>
                {item.label} ({item.customized ? "Customized" : "Default"})
              </MenuItem>
            ))}
          </TextField>
          <FormControlLabel
            control={
              <Checkbox
                checked={draft.enabled}
                onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })}
              />
            }
            label={tx("Template enabled")}
          />
        </Box>
        <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, alignItems: "center" }}>
          <Box component="span" sx={{ fontSize: "0.75rem", fontWeight: 600, color: identityColors.muted }}>
            {tx("Allowed variables:")}
          </Box>
          {draft.allowed_variables.map((variable) => (
            <Chip key={variable} size="small" variant="outlined" label={`{{${variable}}}`} />
          ))}
        </Box>
        <Box
          component="form"
          sx={{ display: "grid", gap: 1.5 }}
          onSubmit={async (event) => {
            event.preventDefault();
            setTemplateBusy(true);
            setTemplateError("");
            setTemplateMessage("");
            try {
              const saved = await api<EmailTemplateView>(
                `/realms/${realm}/buyer-api/email-templates/${selectedKind}`,
                {
                  method: "PUT",
                  body: JSON.stringify({
                    enabled: draft.enabled,
                    subject: draft.subject,
                    intro: draft.intro,
                    button_label: selectedKind === "mfa" ? "" : draft.button_label,
                    closing: draft.closing,
                  }),
                },
              );
              replaceTemplateInList(saved);
              setTemplateMessage(`${saved.label} template saved and audited.`);
            } catch (reason) {
              setTemplateError(
                reason instanceof Error ? reason.message : "Template could not be saved.",
              );
            } finally {
              setTemplateBusy(false);
            }
          }}
        >
          <TextField
            required
            label={tx("Template subject")}
            value={draft.subject}
            slotProps={{ htmlInput: { maxLength: 200 } }}
            onChange={(event) => setDraft({ ...draft, subject: event.target.value })}
          />
          <TextField
            required
            multiline
            minRows={3}
            label={tx("Introductory copy")}
            value={draft.intro}
            slotProps={{ htmlInput: { maxLength: 2000 } }}
            onChange={(event) => setDraft({ ...draft, intro: event.target.value })}
          />
          {selectedKind !== "mfa" ? (
            <TextField
              required
              label={tx("Action button label")}
              value={draft.button_label}
              slotProps={{ htmlInput: { maxLength: 80 } }}
              onChange={(event) => setDraft({ ...draft, button_label: event.target.value })}
            />
          ) : null}
          <TextField
            required
            multiline
            minRows={2}
            label={tx("Closing copy")}
            value={draft.closing}
            slotProps={{ htmlInput: { maxLength: 1000 } }}
            onChange={(event) => setDraft({ ...draft, closing: event.target.value })}
          />
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1.5 }}>
            <Button disabled={templateBusy} type="submit" variant="text">
              {tx("Save template")}
            </Button>
            <Button
              disabled={templateBusy}
              type="button"
              variant="outlined"
              onClick={async () => {
                setTemplateBusy(true);
                setTemplateError("");
                setTemplateMessage("");
                try {
                  const rendered = await api<EmailTemplatePreview>(
                    `/realms/${realm}/buyer-api/email-templates/${selectedKind}/preview`,
                    {
                      method: "POST",
                      body: JSON.stringify({
                        subject: draft.subject,
                        intro: draft.intro,
                        button_label: selectedKind === "mfa" ? "" : draft.button_label,
                        closing: draft.closing,
                      }),
                    },
                  );
                  setPreview(rendered);
                } catch (reason) {
                  setTemplateError(
                    reason instanceof Error ? reason.message : "Template preview failed.",
                  );
                } finally {
                  setTemplateBusy(false);
                }
              }}
            >
              {tx("Preview template")}
            </Button>
            <Button
              disabled={templateBusy || !testRecipient.trim()}
              type="button"
              variant="outlined"
              onClick={async () => {
                setTemplateBusy(true);
                setTemplateError("");
                setTemplateMessage("");
                try {
                  await api(
                    `/realms/${realm}/buyer-api/email-templates/${selectedKind}/test-send`,
                    {
                      method: "POST",
                      body: JSON.stringify({
                        to: testRecipient.trim(),
                        subject: draft.subject,
                        intro: draft.intro,
                        button_label: selectedKind === "mfa" ? "" : draft.button_label,
                        closing: draft.closing,
                      }),
                    },
                  );
                  setTemplateMessage(`Test ${draft.label.toLowerCase()} email sent to ${testRecipient.trim()}.`);
                } catch (reason) {
                  setTemplateError(
                    reason instanceof Error ? reason.message : "Template test send failed.",
                  );
                } finally {
                  setTemplateBusy(false);
                }
              }}
            >
              {tx("Send template test")}
            </Button>
            {draft.customized ? (
              <Button
                disabled={templateBusy}
                type="button"
                variant="text"
                onClick={async () => {
                  setTemplateBusy(true);
                  setTemplateError("");
                  setTemplateMessage("");
                  try {
                    const reset = await api<EmailTemplateView>(
                      `/realms/${realm}/buyer-api/email-templates/${selectedKind}`,
                      { method: "DELETE" },
                    );
                    replaceTemplateInList(reset);
                    setPreview(null);
                    setTemplateMessage(`${reset.label} template reset to default.`);
                  } catch (reason) {
                    setTemplateError(
                      reason instanceof Error ? reason.message : "Template could not be reset.",
                    );
                  } finally {
                    setTemplateBusy(false);
                  }
                }}
              >
                {tx("Reset to default")}
              </Button>
            ) : null}
          </Box>
        </Box>
        {preview ? (
          <Box
            component="section"
            aria-label={tx("Email template preview")}
            sx={{
              borderRadius: "12px",
              borderWidth: "1px",
              borderStyle: "solid",
              borderColor: identityColors.border,
              backgroundColor: identityColors.surface,
              p: 2,
              "& > :not([hidden]) ~ :not([hidden])": { marginTop: 1.5 },
            }}
          >
            <Box component="p" sx={{ fontSize: "0.875rem", fontWeight: 600, color: identityColors.ink }}>
              {tx("Subject:")} {preview.subject}
            </Box>
            <Box
              component="pre"
              sx={{
                whiteSpace: "pre-wrap",
                fontSize: "0.8125rem",
                color: identityColors.ink,
                m: 0,
              }}
            >
              {preview.text}
            </Box>
          </Box>
        ) : null}
        {templateMessage ? (
          <Box component="p" role="status" sx={{ fontSize: "0.875rem", color: identityColors.success }}>
            {templateMessage}
          </Box>
        ) : null}
        {templateError ? (
          <Box component="p" role="alert" sx={{ fontSize: "0.875rem", color: identityColors.error }}>
            {templateError}
          </Box>
        ) : null}
      </Box>
    </>
  );
}

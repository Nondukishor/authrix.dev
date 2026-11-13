"use client";

import { api, DashboardError } from "@/lib/buyer-api";
import { useText } from "@identity/i18n/text";
import { identityColors } from "@identity/ui/tokens";
import { contrastTextColor } from "@identity/ui/utils/color";
import {
  Box,
  Button,
  MenuItem,
  TextField,
} from "@mui/material";
import { useEffect, useState } from "react";
import { EmailBrandingSection } from "./email-branding";

export type LoginBranding = {
  brand_name: string;
  welcome_message: string;
  primary_color: string;
  logo_url: string | null;
  favicon_url?: string | null;
  background_color?: string | null;
  custom_css?: string | null;
};

export type BrandingTarget = { id: string; name: string };
export type BrandingScopeData = {
  applications: BrandingTarget[];
  organizations: BrandingTarget[];
};

export type CustomDomain = {
  id: string;
  domain: string;
  verification_token: string;
  challenge_url: string;
  verified: boolean;
  created_at: string;
  verified_at: string | null;
};

export type BrandingLevel = "realm" | "application" | "organization";

export const DEFAULT_BRANDING: LoginBranding = {
  brand_name: "Identity",
  welcome_message:
    "Use your account credentials or a passkey to continue to your organization.",
  primary_color: identityColors.primary,
  logo_url: null,
  favicon_url: null,
  background_color: null,
  custom_css: null,
};

export function BrandingManagementPage({ realm }: { realm: string }) {
  const tx = useText();

  const [branding, setBranding] = useState<LoginBranding | null>(null);
  const [realmBranding, setRealmBranding] = useState<LoginBranding>(DEFAULT_BRANDING);
  const [scopeData, setScopeData] = useState<BrandingScopeData | null>(null);
  const [scope, setScope] = useState<BrandingLevel>("realm");
  const [targetId, setTargetId] = useState("");
  const [hasOverride, setHasOverride] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [loadingTarget, setLoadingTarget] = useState(false);

  // Logo state
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoInputKey, setLogoInputKey] = useState(0);

  // Favicon state
  const [faviconFile, setFaviconFile] = useState<File | null>(null);
  const [faviconInputKey, setFaviconInputKey] = useState(0);

  // Domains state
  const [domains, setDomains] = useState<CustomDomain[]>([]);
  const [domainInput, setDomainInput] = useState("");
  const [domainMessage, setDomainMessage] = useState("");
  const [domainError, setDomainError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      api<LoginBranding>(`/realms/${realm}/buyer-api/branding`, {}, controller.signal),
      api<BrandingScopeData>(`/realms/${realm}/buyer-api/branding/scopes`, {}, controller.signal),
      api<CustomDomain[]>(`/realms/${realm}/buyer-api/domains`, {}, controller.signal),
    ])
      .then(([base, targets, configuredDomains]) => {
        setRealmBranding(base);
        setBranding(base);
        setScopeData(targets);
        setDomains(configuredDomains);
      })
      .catch((reason: unknown) => {
        if (reason instanceof DOMException && reason.name === "AbortError") return;
        setError(
          reason instanceof DashboardError && reason.status === 403
            ? "Branding settings require workspace owner access."
            : "Sign-in branding is unavailable for this workspace.",
        );
      });
    return () => controller.abort();
  }, [realm]);

  if (error) {
    return (
      <Box component="p" role="alert" sx={{ color: identityColors.error }}>
        {tx(error)}
      </Box>
    );
  }

  if (!branding || !scopeData) {
    return <p role="status">{tx("Loading sign-in branding…")}</p>;
  }

  const targets =
    scope === "application"
      ? scopeData.applications
      : scope === "organization"
        ? scopeData.organizations
        : [];

  const selectTarget = async (level: Exclude<BrandingLevel, "realm">, id: string) => {
    setScope(level);
    setTargetId(id);
    setMessage("");
    setError("");
    if (!id) {
      setBranding(realmBranding);
      setHasOverride(false);
      return;
    }
    setLoadingTarget(true);
    try {
      const value = await api<LoginBranding | null>(`/realms/${realm}/buyer-api/branding/${level}/${id}`);
      setHasOverride(value !== null);
      setBranding(value ? { ...value, logo_url: value.logo_url ?? realmBranding.logo_url, favicon_url: value.favicon_url ?? realmBranding.favicon_url } : realmBranding);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Branding override could not be loaded.");
    } finally {
      setLoadingTarget(false);
    }
  };

  const selectLevel = (level: BrandingLevel) => {
    setScope(level);
    setTargetId("");
    setMessage("");
    setError("");
    setHasOverride(false);
    if (level === "realm") {
      setBranding(realmBranding);
      return;
    }
    const first = (level === "application" ? scopeData.applications : scopeData.organizations)[0];
    if (first) void selectTarget(level, first.id);
    else setBranding(realmBranding);
  };

  const targetName = targets.find((item) => item.id === targetId)?.name;
  const scopeLabel =
    scope === "realm"
      ? "Workspace default"
      : `${scope === "application" ? "Application" : "Organization"} · ${targetName ?? "Choose a target"}`;

  return (
    <Box sx={{ maxWidth: "72rem", display: "flex", flexDirection: "column", gap: 4 }}>
      {/* SECTION 1: Universal Login Appearance & Preview */}
      <Box
        component="div"
        sx={{
          display: "grid",
          gap: 2.5,
          "@media (min-width:1536px)": { gridTemplateColumns: "minmax(0,1fr) minmax(18rem,0.8fr)" },
        }}
      >
        <Box
          component="form"
          sx={{
            "& > :not([hidden]) ~ :not([hidden])": { marginTop: 2 },
            borderRadius: "16px",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: identityColors.border,
            backgroundColor: identityColors.paper,
            p: 2.5,
            "@media (min-width:600px)": { p: 3 },
          }}
          onSubmit={async (event) => {
            event.preventDefault();
            setSaving(true);
            setMessage("");
            setError("");
            try {
              if (scope === "realm") {
                await api(`/realms/${realm}/buyer-api/branding`, {
                  method: "PUT",
                  body: JSON.stringify(branding),
                });
                setRealmBranding(branding);
                setMessage("Workspace branding saved and audited.");
              } else {
                if (!targetId) throw new Error(`Select an ${scope} to customize.`);
                await api(`/realms/${realm}/buyer-api/branding/${scope}/${targetId}`, {
                  method: "PUT",
                  body: JSON.stringify(branding),
                });
                setHasOverride(true);
                setMessage(
                  `${scope === "application" ? "Application" : "Organization"} branding saved and audited.`,
                );
              }
            } catch (reason) {
              setError(reason instanceof Error ? reason.message : "Branding update failed.");
            } finally {
              setSaving(false);
            }
          }}
        >
          <div>
            <Box component="h2" sx={{ fontSize: "1.125rem", fontWeight: 600, color: identityColors.ink }}>
              {tx("Sign-in appearance")}
            </Box>
            <Box
              component="p"
              sx={{ mt: 0.5, fontSize: "0.875rem", lineHeight: "1.5rem", color: identityColors.muted }}
            >
              {tx(
                "Organization overrides take precedence over application overrides, which take precedence over this workspace default. Organization context changes appearance only; membership and authorization remain server-enforced separately.",
              )}
            </Box>
          </div>

          <TextField
            select
            label={tx("Branding level")}
            value={scope}
            onChange={(event) => selectLevel(event.target.value as BrandingLevel)}
          >
            <MenuItem value="realm">{tx("Workspace default")}</MenuItem>
            <MenuItem value="application">{tx("Application override")}</MenuItem>
            <MenuItem value="organization">{tx("Organization override")}</MenuItem>
          </TextField>

          {scope !== "realm" ? (
            <TextField
              select
              label={tx(scope === "application" ? "Application" : "Organization")}
              value={targetId}
              onChange={(event) => void selectTarget(scope, event.target.value)}
            >
              {targets.map((target) => (
                <MenuItem value={target.id} key={target.id}>
                  {target.name}
                </MenuItem>
              ))}
            </TextField>
          ) : null}

          {scope !== "realm" ? (
            <Box component="p" sx={{ fontSize: "0.75rem", color: identityColors.muted }}>
              {hasOverride
                ? tx("This target has its own override.")
                : tx("This target inherits workspace branding until you save an override.")}
            </Box>
          ) : null}

          {loadingTarget ? (
            <Box component="p" role="status" sx={{ fontSize: "0.875rem", color: identityColors.muted }}>
              {tx("Loading selected override…")}
            </Box>
          ) : null}

          <TextField
            label={tx("Brand name")}
            required
            value={branding.brand_name}
            slotProps={{ htmlInput: { maxLength: 80 } }}
            onChange={(event) => setBranding({ ...branding, brand_name: event.target.value })}
          />

          <TextField
            label={tx("Welcome message")}
            required
            multiline
            minRows={3}
            value={branding.welcome_message}
            slotProps={{ htmlInput: { maxLength: 180 } }}
            onChange={(event) => setBranding({ ...branding, welcome_message: event.target.value })}
          />

          <Box
            sx={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 120px", gap: 1.5, alignItems: "start" }}
          >
            <TextField
              label={tx("Primary color hex value")}
              required
              value={branding.primary_color}
              slotProps={{ htmlInput: { pattern: "#[0-9A-Fa-f]{6}", maxLength: 7 } }}
              helperText={tx("Use a six-digit hex color, such as #087A4E.")}
              onChange={(event) => setBranding({ ...branding, primary_color: event.target.value })}
            />
            <TextField
              label={tx("Choose primary color")}
              type="color"
              value={
                /^#(?:[0-9]|[A-F]|[a-f]){6}$/.test(branding.primary_color)
                  ? branding.primary_color
                  : identityColors.primary
              }
              onChange={(event) =>
                setBranding({ ...branding, primary_color: event.target.value.toUpperCase() })
              }
            />
          </Box>

          {/* Background Color Customization */}
          <Box
            sx={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 120px", gap: 1.5, alignItems: "start" }}
          >
            <TextField
              label={tx("Background color hex value")}
              value={branding.background_color ?? ""}
              slotProps={{ htmlInput: { pattern: "#[0-9A-Fa-f]{6}", maxLength: 7 } }}
              helperText={tx("Optional custom login background color, e.g. #0F172A.")}
              placeholder="#FFFFFF"
              onChange={(event) =>
                setBranding({
                  ...branding,
                  background_color: event.target.value.trim() ? event.target.value : null,
                })
              }
            />
            <TextField
              label={tx("Choose background color")}
              type="color"
              value={
                branding.background_color && /^#(?:[0-9]|[A-F]|[a-f]){6}$/.test(branding.background_color)
                  ? branding.background_color
                  : "#FFFFFF"
              }
              onChange={(event) =>
                setBranding({ ...branding, background_color: event.target.value.toUpperCase() })
              }
            />
          </Box>

          {/* Custom CSS */}
          <TextField
            label={tx("Custom CSS")}
            multiline
            minRows={2}
            value={branding.custom_css ?? ""}
            slotProps={{ htmlInput: { maxLength: 8192 } }}
            helperText={tx("Optional CSS styling for login page elements (max 8 KiB). Script/import directives are rejected.")}
            placeholder=".login-layout { font-family: sans-serif; }"
            onChange={(event) =>
              setBranding({
                ...branding,
                custom_css: event.target.value.trim() ? event.target.value : null,
              })
            }
          />

          {/* Logo upload section */}
          <Box
            component="section"
            sx={{
              "& > :not([hidden]) ~ :not([hidden])": { marginTop: 1.5 },
              borderRadius: "12px",
              borderWidth: "1px",
              borderStyle: "solid",
              borderColor: identityColors.border,
              p: 2,
            }}
            aria-label={tx("Logo upload")}
          >
            <div>
              <Box component="h3" sx={{ fontSize: "0.875rem", fontWeight: 600, color: identityColors.ink }}>
                {tx("Sign-in logo")}
              </Box>
              <Box
                component="p"
                sx={{ mt: 0.5, fontSize: "0.75rem", lineHeight: "1.25rem", color: identityColors.muted }}
              >
                {tx(
                  "Upload a PNG logo up to 1 MiB. It is served from this identity service and appears on the sign-in page.",
                )}
              </Box>
            </div>
            {branding.logo_url ? (
              <Box
                component="img"
                src={branding.logo_url}
                alt={`${branding.brand_name} logo`}
                sx={{ maxHeight: 10, maxWidth: 28, borderRadius: "4px", objectFit: "contain" }}
              />
            ) : (
              <Box component="p" sx={{ fontSize: "0.875rem", color: identityColors.muted }}>
                {tx("No logo uploaded.")}
              </Box>
            )}
            <Button component="label" variant="outlined" sx={{ justifySelf: "start" }}>
              {tx("Choose PNG logo")}
              <input
                hidden
                key={logoInputKey}
                type="file"
                accept="image/png,.png"
                onChange={(event) => setLogoFile(event.target.files?.[0] ?? null)}
              />
            </Button>
            <Box component="div" sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
              <Button
                type="button"
                disabled={!logoFile || saving || loadingTarget}
                onClick={async () => {
                  if (!logoFile) return;
                  setSaving(true);
                  setError("");
                  setMessage("");
                  try {
                    if (logoFile.type !== "image/png" || logoFile.size > 1_048_576)
                      throw new Error("Choose a PNG file no larger than 1 MiB.");
                    const bytes = new Uint8Array(await logoFile.arrayBuffer());
                    let binary = "";
                    for (let offset = 0; offset < bytes.length; offset += 0x8000)
                      binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
                    const endpoint =
                      scope === "realm"
                        ? `/realms/${realm}/buyer-api/branding/logo`
                        : `/realms/${realm}/buyer-api/branding/${scope}/${targetId}/logo`;
                    const result = await api<{ logo_url: string }>(endpoint, {
                      method: "PUT",
                      body: JSON.stringify({ data_base64: btoa(binary) }),
                    });
                    setBranding({ ...branding, logo_url: result.logo_url });
                    if (scope === "realm") {
                      setRealmBranding({ ...realmBranding, logo_url: result.logo_url });
                    }
                    setLogoFile(null);
                    setLogoInputKey((value) => value + 1);
                    setMessage("Logo uploaded and audited.");
                  } catch (reason) {
                    setError(reason instanceof Error ? reason.message : "Logo upload failed.");
                  } finally {
                    setSaving(false);
                  }
                }}
                variant="text"
              >
                {tx("Upload logo")}
              </Button>
              {branding.logo_url ? (
                <Button
                  type="button"
                  disabled={saving || loadingTarget}
                  onClick={async () => {
                    setSaving(true);
                    setError("");
                    setMessage("");
                    try {
                      const endpoint =
                        scope === "realm"
                          ? `/realms/${realm}/buyer-api/branding/logo`
                          : `/realms/${realm}/buyer-api/branding/${scope}/${targetId}/logo`;
                      await api(endpoint, { method: "DELETE" });
                      setBranding({ ...branding, logo_url: null });
                      if (scope === "realm") {
                        setRealmBranding({ ...realmBranding, logo_url: null });
                      }
                      setMessage("Logo cleared and audited.");
                    } catch (reason) {
                      setError(reason instanceof Error ? reason.message : "Logo could not be cleared.");
                    } finally {
                      setSaving(false);
                    }
                  }}
                  variant="text"
                >
                  {tx("Remove logo")}
                </Button>
              ) : null}
            </Box>
          </Box>

          {/* Favicon upload section */}
          <Box
            component="section"
            sx={{
              "& > :not([hidden]) ~ :not([hidden])": { marginTop: 1.5 },
              borderRadius: "12px",
              borderWidth: "1px",
              borderStyle: "solid",
              borderColor: identityColors.border,
              p: 2,
            }}
            aria-label={tx("Favicon upload")}
          >
            <div>
              <Box component="h3" sx={{ fontSize: "0.875rem", fontWeight: 600, color: identityColors.ink }}>
                {tx("Browser favicon")}
              </Box>
              <Box
                component="p"
                sx={{ mt: 0.5, fontSize: "0.75rem", lineHeight: "1.25rem", color: identityColors.muted }}
              >
                {tx(
                  "Upload a PNG or ICO favicon up to 256 KiB (max 512x512). It appears on the browser tab during sign-in.",
                )}
              </Box>
            </div>
            {branding.favicon_url ? (
              <Box
                component="img"
                src={branding.favicon_url}
                alt={`${branding.brand_name} favicon`}
                sx={{ maxHeight: 8, maxWidth: 8, borderRadius: "2px", objectFit: "contain" }}
              />
            ) : (
              <Box component="p" sx={{ fontSize: "0.875rem", color: identityColors.muted }}>
                {tx("No favicon uploaded.")}
              </Box>
            )}
            <Button component="label" variant="outlined" sx={{ justifySelf: "start" }}>
              {tx("Choose favicon")}
              <input
                hidden
                key={faviconInputKey}
                type="file"
                accept="image/png,image/x-icon,.png,.ico"
                onChange={(event) => setFaviconFile(event.target.files?.[0] ?? null)}
              />
            </Button>
            <Box component="div" sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
              <Button
                type="button"
                disabled={!faviconFile || saving || loadingTarget}
                onClick={async () => {
                  if (!faviconFile) return;
                  setSaving(true);
                  setError("");
                  setMessage("");
                  try {
                    if (faviconFile.size > 262_144)
                      throw new Error("Choose a favicon file no larger than 256 KiB.");
                    const bytes = new Uint8Array(await faviconFile.arrayBuffer());
                    let binary = "";
                    for (let offset = 0; offset < bytes.length; offset += 0x8000)
                      binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
                    const endpoint =
                      scope === "realm"
                        ? `/realms/${realm}/buyer-api/branding/favicon`
                        : `/realms/${realm}/buyer-api/branding/${scope}/${targetId}/favicon`;
                    const result = await api<{ favicon_url: string }>(endpoint, {
                      method: "PUT",
                      body: JSON.stringify({ data_base64: btoa(binary) }),
                    });
                    setBranding({ ...branding, favicon_url: result.favicon_url });
                    if (scope === "realm") {
                      setRealmBranding({ ...realmBranding, favicon_url: result.favicon_url });
                    }
                    setFaviconFile(null);
                    setFaviconInputKey((value) => value + 1);
                    setMessage("Favicon uploaded and audited.");
                  } catch (reason) {
                    setError(reason instanceof Error ? reason.message : "Favicon upload failed.");
                  } finally {
                    setSaving(false);
                  }
                }}
                variant="text"
              >
                {tx("Upload favicon")}
              </Button>
              {branding.favicon_url ? (
                <Button
                  type="button"
                  disabled={saving || loadingTarget}
                  onClick={async () => {
                    setSaving(true);
                    setError("");
                    setMessage("");
                    try {
                      const endpoint =
                        scope === "realm"
                          ? `/realms/${realm}/buyer-api/branding/favicon`
                          : `/realms/${realm}/buyer-api/branding/${scope}/${targetId}/favicon`;
                      await api(endpoint, { method: "DELETE" });
                      setBranding({ ...branding, favicon_url: null });
                      if (scope === "realm") {
                        setRealmBranding({ ...realmBranding, favicon_url: null });
                      }
                      setMessage("Favicon cleared and audited.");
                    } catch (reason) {
                      setError(reason instanceof Error ? reason.message : "Favicon could not be cleared.");
                    } finally {
                      setSaving(false);
                    }
                  }}
                  variant="text"
                >
                  {tx("Remove favicon")}
                </Button>
              ) : null}
            </Box>
          </Box>

          {message ? (
            <Box component="p" role="status" sx={{ fontSize: "0.875rem", color: identityColors.success }}>
              {tx(message)}
            </Box>
          ) : null}
          {error ? (
            <Box component="p" role="alert" sx={{ fontSize: "0.875rem", color: identityColors.error }}>
              {tx(error)}
            </Box>
          ) : null}

          <Box component="div" sx={{ display: "flex", flexWrap: "wrap", gap: 1.5 }}>
            <Button disabled={saving || loadingTarget} type="submit" variant="text">
              {saving ? tx("Saving…") : `Save ${scope === "realm" ? "workspace default" : "override"}`}
            </Button>
            {scope !== "realm" && hasOverride ? (
              <Button
                disabled={saving || loadingTarget}
                onClick={async () => {
                  setSaving(true);
                  setError("");
                  setMessage("");
                  try {
                    await api(`/realms/${realm}/buyer-api/branding/${scope}/${targetId}`, { method: "DELETE" });
                    setBranding(realmBranding);
                    setHasOverride(false);
                    setMessage("Override cleared. This target now inherits workspace branding.");
                  } catch (reason) {
                    setError(reason instanceof Error ? reason.message : "Override could not be cleared.");
                  } finally {
                    setSaving(false);
                  }
                }}
                type="button"
                variant="text"
              >
                {tx("Clear override")}
              </Button>
            ) : null}
          </Box>
        </Box>

        {/* Interactive Live Sign-in Preview */}
        <Box
          component="section"
          aria-label={tx("Sign-in page preview")}
          sx={{
            borderRadius: "16px",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: identityColors.border,
            backgroundColor: identityColors.paper,
            p: 2.5,
            "@media (min-width:600px)": { p: 3 },
          }}
        >
          <Box
            component="p"
            sx={{
              fontSize: "0.75rem",
              fontWeight: 600,
              textTransform: "uppercase",
              letterSpacing: ".025em",
              color: identityColors.muted,
            }}
          >
            {tx("Preview · ")}
            {scopeLabel}
          </Box>
          <Box
            component="div"
            sx={{
              mt: 2,
              borderRadius: "12px",
              borderWidth: "1px",
              borderStyle: "solid",
              borderColor: identityColors.border,
              backgroundColor: branding.background_color || identityColors.paper,
              p: 2.5,
            }}
          >
            <Box component="span" sx={{ fontSize: "1.125rem", fontWeight: 600, color: identityColors.ink }}>
              {branding.brand_name || "Brand name"}
            </Box>
            {branding.logo_url ? (
              <Box
                component="img"
                src={branding.logo_url}
                alt=""
                sx={{ mt: 1.5, maxHeight: 8, maxWidth: 24, objectFit: "contain" }}
              />
            ) : null}
            <Box component="h3" sx={{ mt: 4, fontSize: "1.5rem", fontWeight: 700, color: identityColors.ink }}>
              {tx("Sign in")}
            </Box>
            <Box
              component="p"
              sx={{
                mt: 1,
                minHeight: 6,
                fontSize: "0.875rem",
                lineHeight: "1.5rem",
                color: identityColors.muted,
              }}
            >
              {branding.welcome_message || "Your welcome message appears here."}
            </Box>
            <Box component="div" sx={{ mt: 2.5, "& > :not([hidden]) ~ :not([hidden])": { marginTop: 1.5 } }}>
              <Box
                component="span"
                sx={{
                  display: "block",
                  height: 5.5,
                  borderRadius: "8px",
                  borderWidth: "1px",
                  borderStyle: "solid",
                  borderColor: identityColors.border,
                  backgroundColor: identityColors.paper,
                }}
                aria-hidden="true"
              />
              <Box
                component="span"
                sx={{
                  display: "block",
                  height: 5.5,
                  borderRadius: "8px",
                  borderWidth: "1px",
                  borderStyle: "solid",
                  borderColor: identityColors.border,
                  backgroundColor: identityColors.paper,
                }}
                aria-hidden="true"
              />
              <Box
                component="span"
                sx={{
                  display: "flex",
                  minHeight: 5.5,
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: "8px",
                  px: 2,
                  fontSize: "0.875rem",
                  fontWeight: 600,
                }}
                style={{
                  backgroundColor: /^#(?:[0-9]|[A-F]|[a-f]){6}$/.test(branding.primary_color)
                    ? branding.primary_color
                    : identityColors.primary,
                  color: contrastTextColor(branding.primary_color),
                }}
              >
                {tx("Sign in")}
              </Box>
            </Box>
          </Box>
          <Box
            component="p"
            sx={{ mt: 1.5, fontSize: "0.75rem", lineHeight: "1.25rem", color: identityColors.muted }}
          >
            {tx("Preview uses the same brand name, welcome text, and button color as browser sign-in.")}
          </Box>
        </Box>
      </Box>

      {/* SECTION 2: Custom Domains */}
      <Box
        component="section"
        sx={{
          "& > :not([hidden]) ~ :not([hidden])": { marginTop: 2 },
          borderRadius: "16px",
          borderWidth: "1px",
          borderStyle: "solid",
          borderColor: identityColors.border,
          backgroundColor: identityColors.paper,
          p: 2.5,
          "@media (min-width:600px)": { p: 3 },
        }}
        aria-label={tx("Custom login domains")}
      >
        <div>
          <Box component="h2" sx={{ fontSize: "1.125rem", fontWeight: 600, color: identityColors.ink }}>
            {tx("Custom login domains")}
          </Box>
          <Box
            component="p"
            sx={{ mt: 0.5, fontSize: "0.875rem", lineHeight: "1.5rem", color: identityColors.muted }}
          >
            {tx(
              "Add a hostname, publish its challenge file over HTTPS, then verify public DNS resolution and a valid TLS certificate. Redirects and private network destinations are rejected.",
            )}
          </Box>
        </div>
        <Box
          component="form"
          sx={{ display: "flex", flexWrap: "wrap", gap: 1.5 }}
          onSubmit={async (event) => {
            event.preventDefault();
            setSaving(true);
            setDomainError("");
            setDomainMessage("");
            try {
              const created = await api<CustomDomain>(`/realms/${realm}/buyer-api/domains`, {
                method: "POST",
                body: JSON.stringify({ domain: domainInput }),
              });
              setDomains((current) => [...current, created].sort((a, b) => a.domain.localeCompare(b.domain)));
              setDomainInput("");
              setDomainMessage("Domain added. Publish the HTTPS challenge response before verifying.");
            } catch (reason) {
              setDomainError(reason instanceof Error ? reason.message : "Domain could not be added.");
            } finally {
              setSaving(false);
            }
          }}
        >
          <TextField
            required
            label={tx("Domain hostname")}
            sx={{ minWidth: 32, flex: "1 1 0%" }}
            slotProps={{ htmlInput: { maxLength: 253 } }}
            value={domainInput}
            onChange={(event) => setDomainInput(event.target.value)}
            placeholder={tx("login.example.com")}
          />
          <Button disabled={saving} sx={{ alignSelf: "end" }} type="submit" variant="text">
            {tx("Add domain")}
          </Button>
        </Box>
        {domains.length ? (
          <Box component="ul" sx={{ "& > :not([hidden]) ~ :not([hidden])": { marginTop: 1.5 } }}>
            {domains.map((domain) => (
              <Box
                component="li"
                key={domain.id}
                sx={{
                  borderRadius: "12px",
                  borderWidth: "1px",
                  borderStyle: "solid",
                  borderColor: identityColors.border,
                  p: 2,
                }}
              >
                <Box
                  component="div"
                  sx={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 1.5,
                  }}
                >
                  <div>
                    <Box component="p" sx={{ fontWeight: 600, color: identityColors.ink }}>
                      {domain.domain}
                    </Box>
                    <Box component="p" sx={{ mt: 0.5, fontSize: "0.875rem", color: identityColors.muted }}>
                      {domain.verified
                        ? `DNS and TLS verified${domain.verified_at ? ` · ${domain.verified_at}` : ""}`
                        : tx("Pending HTTPS ownership check")}
                    </Box>
                  </div>
                  <Box component="div" sx={{ display: "flex", gap: 1 }}>
                    <Button
                      type="button"
                      disabled={saving}
                      onClick={async () => {
                        setSaving(true);
                        setDomainError("");
                        setDomainMessage("");
                        try {
                          await api(`/realms/${realm}/buyer-api/domains/${domain.id}/verify`, {
                            method: "POST",
                          });
                          setDomains(await api<CustomDomain[]>(`/realms/${realm}/buyer-api/domains`));
                          setDomainMessage(`${domain.domain} DNS and TLS ownership verified.`);
                        } catch (reason) {
                          setDomainError(
                            reason instanceof Error
                              ? reason.message
                              : "Domain verification failed. Check the challenge file, public DNS, and certificate.",
                          );
                        } finally {
                          setSaving(false);
                        }
                      }}
                      variant="text"
                    >
                      {tx("Verify DNS and TLS")}
                    </Button>
                    <Button
                      type="button"
                      disabled={saving}
                      onClick={async () => {
                        setSaving(true);
                        setDomainError("");
                        setDomainMessage("");
                        try {
                          await api(`/realms/${realm}/buyer-api/domains/${domain.id}`, { method: "DELETE" });
                          setDomains((current) => current.filter((item) => item.id !== domain.id));
                          setDomainMessage("Custom domain removed and audited.");
                        } catch (reason) {
                          setDomainError(
                            reason instanceof Error ? reason.message : "Domain could not be removed.",
                          );
                        } finally {
                          setSaving(false);
                        }
                      }}
                      variant="text"
                    >
                      {tx("Remove")}
                    </Button>
                  </Box>
                </Box>
                {!domain.verified ? (
                  <Box
                    component="div"
                    sx={{
                      mt: 1.5,
                      borderRadius: "8px",
                      backgroundColor: identityColors.surface,
                      p: 1.5,
                      fontSize: "0.875rem",
                    }}
                  >
                    <p>
                      {tx(
                        "Serve this exact URL over HTTPS with a successful response whose plain-text body is the token shown below:",
                      )}
                    </p>
                    <Box
                      component="code"
                      sx={{ mt: 1, display: "block", overflowWrap: "anywhere", fontSize: "0.75rem" }}
                    >
                      {domain.challenge_url}
                    </Box>
                    <Box
                      component="code"
                      sx={{ mt: 0.5, display: "block", overflowWrap: "anywhere", fontSize: "0.75rem" }}
                    >
                      {domain.verification_token}
                    </Box>
                  </Box>
                ) : null}
              </Box>
            ))}
          </Box>
        ) : (
          <Box
            component="p"
            sx={{
              borderRadius: "12px",
              borderWidth: "1px",
              borderStyle: "dashed",
              borderColor: identityColors.border,
              p: 2,
              fontSize: "0.875rem",
              color: identityColors.muted,
            }}
          >
            {tx("No custom login domains are configured.")}
          </Box>
        )}
        <Box component="p" sx={{ fontSize: "0.75rem", lineHeight: "1.25rem", color: identityColors.muted }}>
          {tx(
            "Verification proves domain control and a valid TLS endpoint. It does not route sign-in traffic: the deployment ingress must be configured for the domain and its certificate before users can access sign-in there.",
          )}
        </Box>
        {domainMessage ? (
          <Box component="p" role="status" sx={{ fontSize: "0.875rem", color: identityColors.success }}>
            {domainMessage}
          </Box>
        ) : null}
        {domainError ? (
          <Box component="p" role="alert" sx={{ fontSize: "0.875rem", color: identityColors.error }}>
            {domainError}
          </Box>
        ) : null}
      </Box>

      {/* SECTION 3: Email Branding & Templates */}
      <Box sx={{ width: "100%" }}>
        <EmailBrandingSection realm={realm} />
      </Box>
    </Box>
  );
}

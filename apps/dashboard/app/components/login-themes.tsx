"use client";

import { api, DashboardError } from "@/lib/buyer-api";
import { useText } from "@identity/i18n/text";
import { identityColors } from "@identity/ui/tokens";
import { Alert, Box, Button, Chip, Stack } from "@mui/material";
import AutoFixHighRounded from "@mui/icons-material/AutoFixHighRounded";
import DeleteOutlineRounded from "@mui/icons-material/DeleteOutlineRounded";
import DownloadRounded from "@mui/icons-material/DownloadRounded";
import UploadFileRounded from "@mui/icons-material/UploadFileRounded";
import { useCallback, useEffect, useState } from "react";
import { QuickThemeEditor, type ThemePackage } from "./quick-theme-editor";

export type LoginTheme = {
  id: string;
  name: string;
  version: string;
  locales: string[];
  has_logo: boolean;
  has_favicon: boolean;
  selected_by: string[];
};

/** Install, select, export and remove login themes for the workspace. */
export function LoginThemesSection({ realm }: { realm: string }) {
  const tx = useText();
  const [themes, setThemes] = useState<LoginTheme[]>([]);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorSeed, setEditorSeed] = useState<ThemePackage | null>(null);
  const [editorKey, setEditorKey] = useState(0);

  const load = useCallback(async () => {
    setThemes(await api<LoginTheme[]>(`/realms/${realm}/buyer-api/themes`));
  }, [realm]);

  useEffect(() => {
    const controller = new AbortController();
    api<LoginTheme[]>(`/realms/${realm}/buyer-api/themes`, {}, controller.signal)
      .then(setThemes)
      .catch((e) => {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : String(e));
      });
    return () => controller.abort();
  }, [realm]);

  const run = async (action: () => Promise<unknown>, success: string) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
      await load();
      setMessage(success);
    } catch (e) {
      setError(e instanceof DashboardError || e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const install = (file: File) =>
    run(async () => {
      let body: unknown;
      try {
        body = JSON.parse(await file.text());
      } catch {
        throw new Error(tx("The theme file is not valid JSON."));
      }
      await api(`/realms/${realm}/buyer-api/themes`, { method: "POST", body: JSON.stringify(body) });
    }, tx("Theme installed."));

  const select = (themeId: string | null) =>
    run(
      () =>
        api(`/realms/${realm}/buyer-api/login-theme`, {
          method: "PUT",
          body: JSON.stringify({ theme_id: themeId }),
        }),
      themeId ? tx("Theme applied to this environment's sign-in pages.") : tx("Theme removed from this environment."),
    );

  const remove = (theme: LoginTheme) =>
    run(() => api(`/realms/${realm}/buyer-api/themes/${theme.id}`, { method: "DELETE" }), tx("Theme uninstalled."));

  const exportTheme = (theme: LoginTheme) =>
    run(async () => {
      const pkg = await api<unknown>(`/realms/${realm}/buyer-api/themes/${theme.id}/package`);
      const url = URL.createObjectURL(new Blob([JSON.stringify(pkg, null, 2)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `${theme.name}-${theme.version}.json`;
      link.click();
      URL.revokeObjectURL(url);
    }, tx("Theme exported."));

  const openBlankEditor = () => {
    setError("");
    setMessage("");
    setEditorSeed(null);
    setEditorKey((k) => k + 1);
    setEditorOpen(true);
  };

  const customizeTheme = async (theme: LoginTheme) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const pkg = await api<ThemePackage>(`/realms/${realm}/buyer-api/themes/${theme.id}/package`);
      setEditorSeed(pkg);
      setEditorKey((k) => k + 1);
      setEditorOpen(true);
    } catch (e) {
      setError(e instanceof DashboardError || e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const installFromEditor = (pkg: ThemePackage, applyNow: boolean) =>
    run(
      async () => {
        const created = await api<LoginTheme>(`/realms/${realm}/buyer-api/themes`, {
          method: "POST",
          body: JSON.stringify(pkg),
        });
        if (applyNow) {
          await api(`/realms/${realm}/buyer-api/login-theme`, {
            method: "PUT",
            body: JSON.stringify({ theme_id: created.id }),
          });
        }
        setEditorOpen(false);
      },
      applyNow
        ? tx("Theme built, installed, and applied to this environment.")
        : tx("Theme built and installed."),
    );

  const active = themes.find((t) => t.selected_by.includes(realm));

  return (
    <Box
      component="section"
      aria-label={tx("Login themes")}
      sx={{
        "& > :not([hidden]) ~ :not([hidden])": { marginTop: 2 },
        borderRadius: "16px",
        border: `1px solid ${identityColors.border}`,
        backgroundColor: identityColors.paper,
        p: 2.5,
        "@media (min-width:600px)": { p: 3 },
      }}
    >
      <div>
        <Box component="h2" sx={{ fontSize: "1.125rem", fontWeight: 600, color: identityColors.ink }}>
          {tx("Login themes")}
        </Box>
        <Box component="p" sx={{ mt: 0.5, fontSize: "0.875rem", lineHeight: "1.5rem", color: identityColors.muted }}>
          {tx(
            "Install a theme package (JSON with CSS, colors, logo, favicon and text overrides) and apply it to this environment. Your own branding settings still take precedence for the logo, favicon and CSS. Themes cannot contain templates or scripts.",
          )}
        </Box>
      </div>
      <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", flexWrap: "wrap" }}>
        <Button component="label" variant="contained" startIcon={<UploadFileRounded />} disabled={busy}>
          {tx("Install theme")}
          <input
            hidden
            type="file"
            accept="application/json,.json"
            aria-label={tx("Theme package file")}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void install(file);
            }}
          />
        </Button>
        <Button
          variant="outlined"
          startIcon={<AutoFixHighRounded />}
          disabled={busy}
          onClick={openBlankEditor}
        >
          {tx("Quick Theme builder")}
        </Button>
        {active ? (
          <Button variant="outlined" disabled={busy} onClick={() => void select(null)}>
            {tx("Use default look")}
          </Button>
        ) : null}
      </Stack>
      {editorOpen ? (
        <QuickThemeEditor
          key={editorKey}
          initialPackage={editorSeed}
          busy={busy}
          onClose={() => setEditorOpen(false)}
          onInstall={installFromEditor}
        />
      ) : null}
      {themes.length === 0 ? (
        <Box component="p" sx={{ fontSize: "0.875rem", color: identityColors.muted }}>
          {tx("No themes are installed.")}
        </Box>
      ) : (
        <Box component="ul" aria-label={tx("Installed themes")} sx={{ listStyle: "none", p: 0, m: 0 }}>
          {themes.map((theme) => {
            const isActive = theme.selected_by.includes(realm);
            return (
              <Box
                component="li"
                key={theme.id}
                sx={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 1.5,
                  alignItems: "center",
                  justifyContent: "space-between",
                  py: 1.5,
                  borderTop: `1px solid ${identityColors.border}`,
                }}
              >
                <Box sx={{ minWidth: 0 }}>
                  <Box sx={{ fontWeight: 600, color: identityColors.ink }}>
                    {theme.name} <Box component="span" sx={{ color: identityColors.muted, fontWeight: 400 }}>{theme.version}</Box>
                  </Box>
                  <Box sx={{ fontSize: "0.8125rem", color: identityColors.muted }}>
                    {[
                      theme.has_logo ? tx("logo") : null,
                      theme.has_favicon ? tx("favicon") : null,
                      theme.locales.length ? `${tx("text")}: ${theme.locales.join(", ")}` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ") || tx("styles only")}
                  </Box>
                </Box>
                <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                  {isActive ? <Chip color="success" size="small" label={tx("Active")} /> : null}
                  {!isActive ? (
                    <Button size="small" variant="outlined" disabled={busy} onClick={() => void select(theme.id)}>
                      {tx("Apply")}
                    </Button>
                  ) : null}
                  <Button
                    size="small"
                    startIcon={<AutoFixHighRounded />}
                    disabled={busy}
                    onClick={() => void customizeTheme(theme)}
                  >
                    {tx("Customize")}
                  </Button>
                  <Button
                    size="small"
                    startIcon={<DownloadRounded />}
                    disabled={busy}
                    onClick={() => void exportTheme(theme)}
                  >
                    {tx("Export")}
                  </Button>
                  <Button
                    size="small"
                    color="error"
                    startIcon={<DeleteOutlineRounded />}
                    disabled={busy || theme.selected_by.length > 0}
                    title={theme.selected_by.length > 0 ? tx("Remove the theme from every environment first.") : undefined}
                    onClick={() => void remove(theme)}
                  >
                    {tx("Uninstall")}
                  </Button>
                </Stack>
              </Box>
            );
          })}
        </Box>
      )}
      {message ? (
        <Alert severity="success" role="status">
          {message}
        </Alert>
      ) : null}
      {error ? (
        <Alert severity="error" role="alert">
          {error}
        </Alert>
      ) : null}
    </Box>
  );
}

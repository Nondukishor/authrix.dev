"use client";

import LanguageRounded from "@mui/icons-material/LanguageRounded";
import { Box, MenuItem, TextField, Typography } from "@mui/material";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { VisuallyHidden } from "./visually-hidden";

export type LocaleOption = { value: string; label: string };

const copy: Record<string, { label: string; region: string; changing: string }> = {
  en: { label: "Language", region: "Language preference", changing: "Changing language…" },
  bn: { label: "ভাষা", region: "ভাষা নির্বাচন", changing: "ভাষা পরিবর্তন হচ্ছে…" },
};

export const LANGUAGE_BAR_HEIGHT = 48;

/**
 * Reserves space for the fixed language bar. Render it first in the layout and the
 * `LanguageSwitcher` last, so the page's own skip link stays the first Tab stop.
 */
export function LanguageBarSpacer() {
  return <Box aria-hidden="true" sx={{ height: LANGUAGE_BAR_HEIGHT }} />;
}

/** Fixed locale bar. Persists the choice in a first-party cookie and re-renders server components. */
export function LanguageSwitcher({
  locale,
  options = [
    { value: "en", label: "English" },
    { value: "bn", label: "বাংলা" },
  ],
  cookieName = "identity_locale",
}: {
  locale: string;
  options?: LocaleOption[];
  cookieName?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const text = copy[locale] ?? copy.en!;
  return (
    <Box
      component="aside"
      aria-label={text.region}
      sx={{
        height: LANGUAGE_BAR_HEIGHT,
        display: "flex",
        alignItems: "center",
        justifyContent: "flex-end",
        gap: 1,
        px: { xs: 2, sm: 3 },
        py: 0.5,
        bgcolor: "background.paper",
        borderBottom: 1,
        borderColor: "divider",
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        zIndex: 1300,
      }}
    >
      <LanguageRounded color="primary" fontSize="small" aria-hidden="true" />
      <Typography component="span" variant="caption" id="language-label">
        {text.label}
      </Typography>
      <TextField
        select
        value={locale}
        disabled={pending}
        size="small"
        slotProps={{ select: { inputProps: { "aria-label": text.label } } }}
        onChange={(event) => {
          const next = event.target.value;
          if (!options.some((option) => option.value === next)) return;
          const secure = location.protocol === "https:" ? "; Secure" : "";
          document.cookie = `${cookieName}=${next}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
          startTransition(() => router.refresh());
        }}
        sx={{ minWidth: 126, "& .MuiSelect-select": { py: 0.75 } }}
      >
        {options.map((option) => (
          <MenuItem key={option.value} value={option.value} lang={option.value}>
            {option.label}
          </MenuItem>
        ))}
      </TextField>
      <VisuallyHidden aria-live="polite">{pending ? text.changing : ""}</VisuallyHidden>
    </Box>
  );
}

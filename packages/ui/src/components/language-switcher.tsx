"use client";

import { Box, FormControl, MenuItem, Select } from "@mui/material";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { VisuallyHidden } from "./visually-hidden";

export type LocaleOption = { value: string; label: string; flag?: string };

const copy: Record<string, { label: string; region: string; changing: string }> = {
  en: { label: "Language", region: "Language preference", changing: "Changing language…" },
  bn: { label: "ভাষা", region: "ভাষা নির্বাচন", changing: "ভাষা পরিবর্তন হচ্ছে…" },
};

const localeFlags: Record<string, string> = { en: "🇺🇸", bn: "🇧🇩" };

export const LANGUAGE_BAR_HEIGHT = 48;

/** Reserves space for the fixed language bar used by the dashboard shell. */
export function LanguageBarSpacer() {
  return <Box aria-hidden="true" sx={{ height: LANGUAGE_BAR_HEIGHT }} />;
}

/** Flag-only locale selector. Persists the choice and refreshes server components. */
export function LanguageSwitcher({
  locale,
  options = [
    { value: "en", label: "English", flag: localeFlags.en },
    { value: "bn", label: "বাংলা", flag: localeFlags.bn },
  ],
  cookieName = "identity_locale",
  inline = false,
  dark = false,
}: {
  locale: string;
  options?: LocaleOption[];
  cookieName?: string;
  inline?: boolean;
  dark?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const text = copy[locale] ?? copy.en!;
  const languageSelect = (
    <FormControl size="small" sx={{ minWidth: inline ? 64 : 72 }}>
      <Select
        value={locale}
        disabled={pending}
        inputProps={{ "aria-label": text.label }}
        renderValue={(value) => {
          const option = options.find((item) => item.value === value);
          return (
            <Box component="span" aria-hidden="true" sx={{ fontSize: 20, lineHeight: 1 }}>
              {option?.flag ?? localeFlags[String(value)] ?? "🌐"}
            </Box>
          );
        }}
        onChange={(event) => {
          const next = event.target.value;
          if (!options.some((option) => option.value === next)) return;
          const secure = location.protocol === "https:" ? "; Secure" : "";
          document.cookie = `${cookieName}=${next}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
          startTransition(() => router.refresh());
        }}
        sx={{
          minHeight: 44,
          color: dark ? "common.white" : "text.primary",
          "& .MuiSelect-icon": { color: dark ? "common.white" : undefined },
          "& .MuiOutlinedInput-notchedOutline": {
            borderColor: dark ? "rgba(255,255,255,.35)" : undefined,
          },
          "&:hover .MuiOutlinedInput-notchedOutline": {
            borderColor: dark ? "rgba(255,255,255,.7)" : undefined,
          },
          "& .MuiSelect-select": { display: "flex", alignItems: "center", py: 0.5, pr: 4 },
        }}
      >
        {options.map((option) => (
          <MenuItem key={option.value} value={option.value} lang={option.value}>
            <Box component="span" aria-hidden="true" sx={{ mr: 1.25, fontSize: 20, lineHeight: 1 }}>
              {option.flag ?? localeFlags[option.value] ?? "🌐"}
            </Box>
            {option.label}
          </MenuItem>
        ))}
      </Select>
    </FormControl>
  );

  return (
    <>
      {inline ? (
        languageSelect
      ) : (
        <Box
          component="aside"
          aria-label={text.region}
          sx={{
            height: LANGUAGE_BAR_HEIGHT,
            display: "flex",
            alignItems: "center",
            justifyContent: "flex-end",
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
          {languageSelect}
        </Box>
      )}
      <VisuallyHidden aria-live="polite">{pending ? text.changing : ""}</VisuallyHidden>
    </>
  );
}

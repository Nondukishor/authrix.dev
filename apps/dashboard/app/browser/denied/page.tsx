import { getText } from "@identity/i18n/server";
import { withOverrides } from "@identity/i18n/text";
import { identityColors } from "@identity/ui/tokens";
import { Box } from "@mui/material";
import type { Metadata } from "next";
import { AuthShell } from "@/app/components/auth-shell";
import { resolveBrowserTheme, type ThemeSearchParams } from "@/lib/browser-theme";

export const metadata: Metadata = { title: "Access declined" };

type Props = {
  searchParams: Promise<ThemeSearchParams>;
};

export default async function DeniedPage({ searchParams }: Props) {
  const baseText = await getText();
  const query = await searchParams;
  const theme = await resolveBrowserTheme(query);
  const tx = withOverrides(baseText, theme.messages);

  return (
    <AuthShell
      eyebrow="PERMISSION REQUEST"
      title="Access was declined"
      description="You chose not to grant this application access."
      pageType="error"
      layout={theme.theme_layout}
      branding={theme.branding}
      textOverrides={theme.messages}
    >
      <Box component="p" sx={{ fontSize: "1rem", lineHeight: "1.75rem", color: identityColors.muted }}>
        {tx("No new authorization was created. You may close this page or return to the application that sent you here.")}
      </Box>
    </AuthShell>
  );
}

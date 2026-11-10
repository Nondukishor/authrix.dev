import { useText } from "@identity/i18n/text";
import { identityColors } from "@identity/ui/tokens";
import { Box } from "@mui/material";
import type { Metadata } from "next";
import { AuthShell } from "@/app/components/auth-shell";

export const metadata: Metadata = { title: "Access declined" };

export default function DeniedPage() {
  const tx = useText();

  return (
    <AuthShell
      eyebrow={tx("PERMISSION REQUEST")}
      title={tx("Access was declined")}
      description={tx("You chose not to grant this application access.")}
    >
      <Box component="p" sx={{"fontSize":"1rem","lineHeight":"1.75rem","color":identityColors.muted}}>
        {tx("No new authorization was created. You may close this page or return to the application that sent you here.")}</Box>
    </AuthShell>
  );
}

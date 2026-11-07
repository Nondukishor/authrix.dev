import { identityColors } from "../../design-tokens";
import { Box } from "@mui/material";
import type { Metadata } from "next";
import { AuthShell } from "@/app/components/auth-shell";

export const metadata: Metadata = { title: "Access declined" };

export default function DeniedPage() {
  return (
    <AuthShell
      eyebrow="PERMISSION REQUEST"
      title="Access was declined"
      description="You chose not to grant this application access."
    >
      <Box component="p" sx={{"fontSize":"1rem","lineHeight":"1.75rem","color":identityColors.muted}}>
        No new authorization was created. You may close this page or return to the application that
        sent you here.
      </Box>
    </AuthShell>
  );
}

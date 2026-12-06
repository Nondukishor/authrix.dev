import { ErrorState } from "@identity/ui/components/error-state";
import { Button } from "@mui/material";

export default function DashboardNotFound() {
  return (
    <ErrorState
      fullPage
      severity="info"
      badge="404 · NOT FOUND"
      title="Console page not found"
      message="The workspace route you requested does not exist or is no longer available. Select a workspace or sign in to continue."
      primaryAction={
        <Button href="/workspaces" variant="contained" sx={{ minHeight: 44, px: 2.5 }}>
          Back to workspaces
        </Button>
      }
      secondaryAction={
        <Button href="/login" variant="outlined" sx={{ minHeight: 44, px: 2.5 }}>
          Sign in
        </Button>
      }
    />
  );
}

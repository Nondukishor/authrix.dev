import { ErrorState } from "@identity/ui/components/error-state";
import { Button } from "@mui/material";
import { SiteChrome } from "./components/site-chrome";

export default function NotFound() {
  return (
    <SiteChrome>
      <ErrorState
        fullPage
        severity="info"
        badge="404 · NOT FOUND"
        title="Page not found"
        message="The page you requested does not exist or may have moved. Check the URL or return to the isauthrisk.com overview."
        primaryAction={
          <Button href="/" variant="contained" sx={{ minHeight: 44, px: 2.5 }}>
            Back to home
          </Button>
        }
        secondaryAction={
          <Button href="/docs" variant="outlined" sx={{ minHeight: 44, px: 2.5 }}>
            Read documentation
          </Button>
        }
      />
    </SiteChrome>
  );
}

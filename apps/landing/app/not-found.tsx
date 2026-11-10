import { EmptyState } from "@identity/ui/components/empty-state";
import { Button, Container } from "@mui/material";

export default function NotFound() {
  return (
    <Container maxWidth="sm" sx={{ py: 10 }}>
      <EmptyState
        title={<span role="heading" aria-level={1}>Page not found</span>}
        description="The page you are looking for does not exist."
        action={<Button href="/" variant="contained">Back to home</Button>}
      />
    </Container>
  );
}

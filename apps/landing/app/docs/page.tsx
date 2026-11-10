import { AppLink } from "@identity/ui/components/app-link";
import { FeatureCard } from "@identity/ui/components/feature-card";
import { PageHeader } from "@identity/ui/components/page-header";
import { dashboardUrl } from "@identity/ui/utils/urls";
import { Box, Button } from "@mui/material";
import type { Metadata } from "next";
import { docSections } from "@/lib/docs";

export const metadata: Metadata = {
  title: "Documentation",
  description: "Integrate Identity with OpenID Connect, OAuth 2.0, SAML and SCIM.",
};

export default function DocsIndexPage() {
  return (
    <>
      <PageHeader
        eyebrow="Documentation"
        title="Build with Identity"
        description="Guides for connecting applications, managing organizations and securing sign-in."
        actions={
          <Button href={dashboardUrl("/swagger-ui/")} variant="outlined">
            API reference
          </Button>
        }
      />
      <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "1fr", sm: "repeat(2,minmax(0,1fr))" } }}>
        {docSections.flatMap((section) =>
          section.pages.map((page) => (
            <FeatureCard
              key={page.slug}
              title={
                <AppLink href={`/docs/${page.slug}`} underline="hover">
                  {page.title}
                </AppLink>
              }
            >
              {page.description}
            </FeatureCard>
          )),
        )}
      </Box>
    </>
  );
}

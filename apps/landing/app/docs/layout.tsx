import { SideNav } from "@identity/ui/components/side-nav";
import { Box, Container } from "@mui/material";
import type { ReactNode } from "react";
import { docSections } from "@/lib/docs";
import { SiteChrome } from "../components/site-chrome";

const sections = [
  { title: "Overview", items: [{ label: "Introduction", href: "/docs" }] },
  ...docSections.map((section) => ({
    title: section.title,
    items: section.pages.map((page) => ({ label: page.title, href: `/docs/${page.slug}` })),
  })),
];

export default function DocsLayout({ children }: { children: ReactNode }) {
  return (
    <SiteChrome>
      <Container maxWidth="lg" sx={{ py: { xs: 4, md: 6 } }}>
        <Box sx={{ display: "grid", gap: { xs: 3, md: 6 }, gridTemplateColumns: { xs: "1fr", md: "240px minmax(0,1fr)" } }}>
          <Box component="aside" sx={{ position: { md: "sticky" }, top: { md: 96 }, alignSelf: "start" }}>
            <SideNav label="Documentation" sections={sections} />
          </Box>
          <Box sx={{ minWidth: 0, maxWidth: 820 }}>
            {children}
          </Box>
        </Box>
      </Container>
    </SiteChrome>
  );
}

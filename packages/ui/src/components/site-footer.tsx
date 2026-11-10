import { Box, Container, Stack, Typography } from "@mui/material";
import { AppLink } from "./app-link";
import { BrandMark } from "./brand-mark";
import type { NavItem } from "./site-header";

export type FooterGroup = { title: string; links: NavItem[] };

/** Footer with grouped links and a legal line. */
export function SiteFooter({ groups, note }: { groups: FooterGroup[]; note?: string }) {
  return (
    <Box component="footer" sx={{ borderTop: 1, borderColor: "divider", bgcolor: "background.paper", py: 6 }}>
      <Container maxWidth="xl">
        <Box
          sx={{
            display: "grid",
            gap: 4,
            gridTemplateColumns: { xs: "1fr", md: `minmax(0,1.4fr) repeat(${groups.length}, minmax(0,1fr))` },
          }}
        >
          <Box>
            <BrandMark />
            {note ? (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 2, maxWidth: 360 }}>
                {note}
              </Typography>
            ) : null}
          </Box>
          {groups.map((group) => (
            <Box component="nav" key={group.title} aria-label={group.title}>
              <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                {group.title}
              </Typography>
              <Stack spacing={1} sx={{ mt: 1.5 }}>
                {group.links.map((link) => (
                  <AppLink key={link.href} href={link.href} variant="body2" underline="hover">
                    {link.label}
                  </AppLink>
                ))}
              </Stack>
            </Box>
          ))}
        </Box>
      </Container>
    </Box>
  );
}

import { Box, Container, Stack, Typography } from "@mui/material";
import { identityColors } from "../tokens";
import { AppLink } from "./app-link";
import { BrandMark } from "./brand-mark";
import type { NavItem } from "./site-header";

export type FooterGroup = { title: string; links: NavItem[] };

/** Obsidian dark footer with grouped links (dealt footer: footer-dark). */
export function SiteFooter({ groups, note }: { groups: FooterGroup[]; note?: string }) {
  return (
    <Box
      component="footer"
      sx={{
        borderTop: 1,
        borderColor: identityColors.borderOnDark,
        bgcolor: identityColors.forest,
        color: identityColors.onDark,
        py: 7,
      }}
    >
      <Container maxWidth="lg">
        <Box
          sx={{
            display: "grid",
            gap: 4,
            gridTemplateColumns: {
              xs: "1fr",
              md: `minmax(0,1.5fr) repeat(${groups.length}, minmax(0,1fr))`,
            },
          }}
        >
          <Box>
            <BrandMark inverse />
            {note ? (
              <Typography variant="body2" sx={{ mt: 2, maxWidth: 360, color: identityColors.onDarkMuted }}>
                {note}
              </Typography>
            ) : null}
          </Box>
          {groups.map((group) => (
            <Box component="nav" key={group.title} aria-label={group.title}>
              <Typography
                variant="overline"
                sx={{ color: identityColors.onDark, display: "block", mb: 1.5 }}
              >
                {group.title}
              </Typography>
              <Stack spacing={1}>
                {group.links.map((link) => (
                  <AppLink
                    key={link.href}
                    href={link.href}
                    variant="body2"
                    underline="hover"
                    sx={{
                      color: identityColors.onDarkMuted,
                      "&:visited": { color: identityColors.onDarkMuted },
                      "&:hover": { color: identityColors.onDark },
                    }}
                  >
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

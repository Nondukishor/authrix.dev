"use client";

import { AppBar, Box, Button, Container, Stack, Toolbar } from "@mui/material";
import NextLink from "next/link";
import type { ReactNode } from "react";
import { BrandMark } from "./brand-mark";

export type NavItem = { label: string; href: string };

/** Top navigation bar shared by marketing and documentation pages. */
export function SiteHeader({
  homeHref = "/",
  homeLabel = "Identity home",
  brandLabel,
  nav = [],
  languageControl,
  actions,
}: {
  homeHref?: string;
  homeLabel?: string;
  brandLabel?: string;
  nav?: NavItem[];
  languageControl?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <AppBar
      position="sticky"
      color="inherit"
      elevation={0}
      sx={{ top: 0, borderBottom: 1, borderColor: "divider", bgcolor: "background.paper" }}
    >
      <Container maxWidth="xl">
        <Toolbar disableGutters sx={{ minHeight: 68, gap: 2 }}>
          <Box
            component={NextLink}
            href={homeHref}
            aria-label={homeLabel}
            sx={{ display: "inline-flex", color: "inherit", textDecoration: "none", borderRadius: 1 }}
          >
            <BrandMark label={brandLabel} />
          </Box>
          {nav.length ? (
            <Box
              component="nav"
              aria-label="Primary"
              sx={{ display: { xs: "none", md: "flex" }, gap: 0.5, ml: 2 }}
            >
              {nav.map((item) => (
                <Button key={item.href} component={NextLink} href={item.href} color="inherit">
                  {item.label}
                </Button>
              ))}
            </Box>
          ) : null}
          <Stack direction="row" spacing={1} sx={{ ml: "auto", alignItems: "center", minWidth: 0 }}>
            {languageControl}
            {actions}
          </Stack>
        </Toolbar>
      </Container>
    </AppBar>
  );
}

"use client";

import { AppBar, Box, Button, Container, Stack, Toolbar } from "@mui/material";
import NextLink from "next/link";
import type { ReactNode } from "react";
import { identityColors } from "../tokens";
import { BrandMark } from "./brand-mark";

export type NavItem = { label: string; href: string };

/** Frosted top navigation bar with centred links (dealt nav: nav-centre). */
export function SiteHeader({
  homeHref = "/",
  homeLabel = "Authrix home",
  brandLabel = "Authrix",
  nav = [],
  languageControl,
  actions,
  dark = false,
}: {
  homeHref?: string;
  homeLabel?: string;
  brandLabel?: string;
  nav?: NavItem[];
  languageControl?: ReactNode;
  actions?: ReactNode;
  dark?: boolean;
}) {
  return (
    <AppBar
      position="sticky"
      color="inherit"
      elevation={0}
      sx={{
        top: 0,
        borderBottom: 1,
        borderColor: dark ? identityColors.borderOnDark : "divider",
        bgcolor: dark ? "rgba(10,13,20,0.86)" : identityColors.glass,
        color: dark ? identityColors.onDark : identityColors.ink,
        backdropFilter: "blur(12px)",
      }}
    >
      <Container maxWidth="lg">
        <Toolbar
          disableGutters
          sx={{
            minHeight: 64,
            display: "grid",
            gridTemplateColumns: { xs: "1fr auto", md: "1fr auto 1fr" },
            alignItems: "center",
            gap: 2,
          }}
        >
          <Box
            component={NextLink}
            href={homeHref}
            aria-label={homeLabel}
            sx={{
              display: "inline-flex",
              justifySelf: "start",
              color: "inherit",
              textDecoration: "none",
              borderRadius: 1,
            }}
          >
            <BrandMark inverse={dark} label={brandLabel} />
          </Box>
          {nav.length ? (
            <Box
              component="nav"
              aria-label="Primary"
              sx={{
                display: { xs: "none", md: "flex" },
                justifySelf: "center",
                gap: 0.5,
              }}
            >
              {nav.map((item) => (
                <Button
                  key={item.href}
                  component={NextLink}
                  href={item.href}
                  color="inherit"
                  sx={{
                    fontSize: "0.9rem",
                    px: 1.5,
                    color: dark ? identityColors.onDarkMuted : identityColors.muted,
                    "&:hover": {
                      color: dark ? identityColors.onDark : identityColors.ink,
                      bgcolor: dark ? identityColors.onDarkHover : identityColors.hover,
                    },
                  }}
                >
                  {item.label}
                </Button>
              ))}
            </Box>
          ) : (
            <Box sx={{ display: { xs: "none", md: "block" } }} />
          )}
          <Stack
            direction="row"
            spacing={1}
            sx={{ justifySelf: "end", alignItems: "center", minWidth: 0 }}
          >
            {languageControl}
            {actions}
          </Stack>
        </Toolbar>
      </Container>
    </AppBar>
  );
}

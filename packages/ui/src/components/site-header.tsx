"use client";

import CloseRounded from "@mui/icons-material/CloseRounded";
import MenuRounded from "@mui/icons-material/MenuRounded";
import { AppBar, Box, Button, Container, Drawer, IconButton, Stack, Toolbar } from "@mui/material";
import NextLink from "next/link";
import { type ReactNode, useId, useState } from "react";
import { identityColors } from "../tokens";
import { BrandMark } from "./brand-mark";

export type NavItem = { label: string; href: string };

/** Frosted top navigation bar with centred links and an accessible mobile drawer (dealt nav: nav-centre). */
export function SiteHeader({
  homeHref = "/",
  homeLabel = "isauthrisk.com home",
  brandLabel = "isauthrisk.com",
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
  const [mobileOpen, setMobileOpen] = useState(false);
  const mobileNavId = useId();
  const closeMenu = () => setMobileOpen(false);

  return (
    <AppBar
      position="sticky"
      color="inherit"
      elevation={0}
      sx={{
        top: 0,
        borderBottom: 1,
        borderColor: dark ? identityColors.borderOnDark : "divider",
        bgcolor: dark ? "rgba(10,13,20,0.88)" : identityColors.glass,
        color: dark ? identityColors.onDark : identityColors.ink,
        backdropFilter: "blur(12px)",
      }}
    >
      <Container maxWidth="lg">
        <Toolbar
          disableGutters
          sx={{
            minHeight: 68,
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
              alignItems: "center",
              minHeight: 44,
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
                    minHeight: 44,
                    fontSize: "0.9rem",
                    px: 1.75,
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
            <Stack
              direction="row"
              spacing={1}
              sx={{ display: { xs: "none", md: "flex" }, alignItems: "center" }}
            >
              {actions}
            </Stack>
            {nav.length || actions ? (
              <IconButton
                type="button"
                aria-label={mobileOpen ? "Close navigation" : "Open navigation"}
                aria-expanded={mobileOpen}
                aria-controls={mobileNavId}
                onClick={() => setMobileOpen((open) => !open)}
                sx={{
                  display: { xs: "inline-flex", md: "none" },
                  minWidth: 44,
                  minHeight: 44,
                  color: dark ? identityColors.onDark : identityColors.ink,
                  border: 1,
                  borderColor: dark ? identityColors.onDarkBorder : identityColors.border,
                  borderRadius: 1.5,
                }}
              >
                {mobileOpen ? <CloseRounded /> : <MenuRounded />}
              </IconButton>
            ) : null}
          </Stack>
        </Toolbar>
      </Container>

      <Drawer
        id={mobileNavId}
        anchor="right"
        open={mobileOpen}
        onClose={closeMenu}
        ModalProps={{ keepMounted: true }}
        slotProps={{
          paper: {
            sx: {
              width: "min(100vw, 340px)",
              bgcolor: dark ? identityColors.forest : identityColors.paper,
              color: dark ? identityColors.onDark : identityColors.ink,
              borderLeft: 1,
              borderColor: dark ? identityColors.borderOnDark : identityColors.border,
              p: 2.5,
              display: "flex",
              flexDirection: "column",
              gap: 2,
            },
          },
        }}
      >
        <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between" }}>
          <BrandMark inverse={dark} label={brandLabel} />
          <IconButton
            type="button"
            aria-label="Close navigation"
            onClick={closeMenu}
            sx={{
              minWidth: 44,
              minHeight: 44,
              color: dark ? identityColors.onDark : identityColors.ink,
            }}
          >
            <CloseRounded />
          </IconButton>
        </Stack>

        {nav.length ? (
          <Stack component="nav" aria-label="Mobile navigation" spacing={0.75}>
            {nav.map((item) => (
              <Button
                key={item.href}
                component={NextLink}
                href={item.href}
                onClick={closeMenu}
                color="inherit"
                fullWidth
                sx={{
                  minHeight: 46,
                  justifyContent: "flex-start",
                  px: 1.5,
                  fontSize: "0.98rem",
                  color: dark ? identityColors.onDark : identityColors.ink,
                  "&:hover": {
                    bgcolor: dark ? identityColors.onDarkHover : identityColors.hover,
                  },
                }}
              >
                {item.label}
              </Button>
            ))}
          </Stack>
        ) : null}

        {actions ? (
          <Stack
            spacing={1.25}
            onClick={closeMenu}
            sx={{
              mt: "auto",
              pt: 2,
              borderTop: 1,
              borderColor: dark ? identityColors.borderOnDark : identityColors.border,
              "& > a, & > button": { width: "100%", minHeight: 46 },
            }}
          >
            {actions}
          </Stack>
        ) : null}
      </Drawer>
    </AppBar>
  );
}

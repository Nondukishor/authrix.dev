"use client";

import { useState } from "react";
import { Box, Button, Chip, Stack, Typography } from "@mui/material";
import PauseRounded from "@mui/icons-material/PauseRounded";
import PlayArrowRounded from "@mui/icons-material/PlayArrowRounded";
import { identityColors } from "@identity/ui/tokens";

const PROTOCOLS = [
  "OpenID Connect",
  "OAuth 2.0 + PKCE",
  "SAML 2.0 SP & IdP",
  "SCIM 2.0 Provisioning",
  "WebAuthn Passkeys",
  "DPoP (ES256)",
  "PAR (RFC 9126)",
  "CIBA Backchannel",
  "SPIFFE JWT-SVID",
  "Kubernetes SA Auth",
  "OpenID4VCI SD-JWT",
  "Docker Registry v2",
  "Kerberos SPNEGO",
  "N-Level Organizations",
];

const HERO_TABS = [
  {
    id: "oidc",
    label: "OIDC Token Flow",
    realm: "acme-prod",
    endpoint: "POST /realms/acme-prod/protocol/openid-connect/token",
    status: "200 OK · 11ms",
    lines: [
      { key: "grant_type", val: "authorization_code (PKCE S256 verified)" },
      { key: "client_auth", val: "private_key_jwt (RS256 · jti single-use)" },
      { key: "amr / acr", val: '["pwd", "webauthn"] · urn:identity:loa:2' },
      { key: "org_scope", val: "acme-corp / emea / enterprise-west (depth 3)" },
      { key: "dpop_jkt", val: "bound · es256 thumbprint verified" },
    ],
  },
  {
    id: "org",
    label: "N-Level Org RBAC",
    realm: "acme-prod",
    endpoint: "GET /admin/realms/acme-prod/admin-permissions/evaluate",
    status: "200 OK · 4ms",
    lines: [
      { key: "subject", val: "usr_019a4f (delegated realm admin)" },
      { key: "hierarchy", val: "Global -> EMEA -> Germany -> Munich Ops" },
      { key: "role_scope", val: "subtree inheritance (outrank + containment)" },
      { key: "fgap_policy", val: "user:manage -> allow (explicit deny checked)" },
      { key: "audit_event", val: "recorded · actor_kind=user · redacted" },
    ],
  },
  {
    id: "federation",
    label: "Broker & SCIM",
    realm: "acme-prod",
    endpoint: "POST /realms/acme-prod/broker/partner-saml/saml/acs",
    status: "303 See Other · 14ms",
    lines: [
      { key: "xml_sig", val: "xmlsec1 RSA-SHA256 verified (strict c14n)" },
      { key: "assertion", val: "ACS destination + InResponseTo + replay checked" },
      { key: "linking", val: "explicit subject link only (never email auto-link)" },
      { key: "scim_sync", val: "PATCH /scim/v2/Users · group membership synced" },
      { key: "session", val: "PostgreSQL persisted · stateless HA ready" },
    ],
  },
] as const;

/** Interactive isauthrisk.com IAM product window inside the centred hero frame. */
export function HeroProductWindow() {
  const [activeTab, setActiveTab] = useState<(typeof HERO_TABS)[number]["id"]>("oidc");
  const current = HERO_TABS.find((t) => t.id === activeTab) ?? HERO_TABS[0];

  return (
    <Box
      sx={{
        maxWidth: 920,
        mx: "auto",
        borderRadius: "12px 12px 0 0",
        border: `1px solid ${identityColors.borderOnDark}`,
        borderBottom: "none",
        bgcolor: "#0D121C",
        boxShadow: identityColors.shadowHero,
        overflow: "hidden",
        textAlign: "left",
      }}
    >
      {/* Window chrome */}
      <Stack
        direction="row"
        spacing={1.5}
        sx={{
          px: 2.5,
          py: 1.5,
          borderBottom: `1px solid ${identityColors.borderOnDark}`,
          bgcolor: "#111725",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
        }}
      >
        <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
          <Box sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: "#334155" }} />
          <Box sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: "#334155" }} />
          <Box sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: "#334155" }} />
          <Typography
            component="span"
            sx={{
              ml: 1,
              fontFamily: "var(--font-mono), monospace",
              fontSize: "0.75rem",
              color: identityColors.onDarkMuted,
            }}
          >
            realm/{current.realm}
          </Typography>
        </Stack>
        <Stack direction="row" spacing={0.75} role="tablist" aria-label="Live protocol traces">
          {HERO_TABS.map((tab) => {
            const selected = tab.id === activeTab;
            return (
              <Button
                key={tab.id}
                role="tab"
                aria-selected={selected}
                size="small"
                onClick={() => setActiveTab(tab.id)}
                sx={{
                  minHeight: 30,
                  px: 1.5,
                  py: 0.25,
                  fontSize: "0.78rem",
                  borderRadius: 1.5,
                  color: selected ? "#0A0D14" : identityColors.onDarkMuted,
                  bgcolor: selected ? identityColors.secondary : "transparent",
                  "&:hover": {
                    bgcolor: selected ? identityColors.secondary : identityColors.onDarkHover,
                    color: selected ? "#0A0D14" : identityColors.onDark,
                  },
                }}
              >
                {tab.label}
              </Button>
            );
          })}
        </Stack>
      </Stack>

      {/* Window body */}
      <Box sx={{ p: { xs: 2, sm: 3 } }}>
        <Stack
          direction={{ xs: "column", sm: "row" }}
          spacing={1}
          sx={{
            justifyContent: "space-between",
            alignItems: { sm: "center" },
            pb: 2,
            mb: 2,
            borderBottom: `1px solid ${identityColors.onDarkDivider}`,
          }}
        >
          <Typography
            sx={{
              fontFamily: "var(--font-mono), monospace",
              fontSize: { xs: "0.78rem", sm: "0.84rem" },
              color: identityColors.onDark,
              wordBreak: "break-all",
            }}
          >
            {current.endpoint}
          </Typography>
          <Chip
            size="small"
            label={current.status}
            sx={{
              bgcolor: "rgba(90,185,252,0.14)",
              color: identityColors.secondary,
              fontFamily: "var(--font-mono), monospace",
              fontSize: "0.72rem",
              width: "fit-content",
            }}
          />
        </Stack>

        <Stack spacing={1.25}>
          {current.lines.map((line) => (
            <Box
              key={line.key}
              sx={{
                display: "grid",
                gridTemplateColumns: { xs: "1fr", sm: "150px 1fr" },
                gap: { xs: 0.25, sm: 2 },
                fontFamily: "var(--font-mono), monospace",
                fontSize: "0.82rem",
              }}
            >
              <Typography
                component="span"
                sx={{ fontFamily: "inherit", fontSize: "inherit", color: identityColors.onDarkMuted }}
              >
                {line.key}
              </Typography>
              <Typography
                component="span"
                sx={{ fontFamily: "inherit", fontSize: "inherit", color: identityColors.onDark }}
              >
                {line.val}
              </Typography>
            </Box>
          ))}
        </Stack>
      </Box>
    </Box>
  );
}

/** Dealt Moment 1: marquee-row with edge fade, hover pause, and explicit Pause/Resume control. */
export function ProtocolMarquee() {
  const [paused, setPaused] = useState(false);
  const doubled = [...PROTOCOLS, ...PROTOCOLS];

  return (
    <Box sx={{ position: "relative" }}>
      <Stack
        direction="row"
        spacing={2}
        sx={{ alignItems: "center", justifyContent: "space-between", mb: 2 }}
      >
        <Typography variant="overline" color="text.secondary">
          Supported identity protocols & standards
        </Typography>
        <Button
          size="small"
          variant="outlined"
          onClick={() => setPaused((p) => !p)}
          startIcon={paused ? <PlayArrowRounded fontSize="small" /> : <PauseRounded fontSize="small" />}
          aria-pressed={paused}
          sx={{ minHeight: 34, px: 1.5, fontSize: "0.8rem" }}
        >
          {paused ? "Resume" : "Pause"}
        </Button>
      </Stack>
      <Box
        sx={{
          overflow: "hidden",
          maskImage: "linear-gradient(90deg, transparent 0%, #000 8%, #000 92%, transparent 100%)",
          WebkitMaskImage: "linear-gradient(90deg, transparent 0%, #000 8%, #000 92%, transparent 100%)",
          py: 1,
        }}
      >
        <Box className="ts-marquee-track" data-paused={paused ? "true" : "false"}>
          {doubled.map((item, idx) => (
            <Box
              key={`${item}-${idx}`}
              sx={{
                px: 2,
                py: 1,
                borderRadius: 2,
                border: `1px solid ${identityColors.border}`,
                bgcolor: identityColors.paper,
                fontFamily: "var(--font-mono), monospace",
                fontSize: "0.82rem",
                fontWeight: 500,
                color: identityColors.ink,
                whiteSpace: "nowrap",
              }}
            >
              {item}
            </Box>
          ))}
        </Box>
      </Box>
    </Box>
  );
}

/** Dealt Moment 2: proof figures strip (counter-rolls style with tabular numbers). */
export function ProofMetricsRow() {
  const metrics = [
    { value: "108", label: "PostgreSQL migrations", detail: "Strict relational schema with FK & check invariants" },
    { value: "72", label: "Keycloak-mapped capabilities", detail: "Audited against pinned Keycloak 26.4.2 matrix" },
    { value: "N-level", label: "Organization depth", detail: "Arbitrary nested trees with local & subtree RBAC" },
    { value: "1", label: "Stateless Rust binary", detail: "PostgreSQL-backed sessions with zero external cache" },
  ];

  return (
    <Box
      sx={{
        display: "grid",
        gap: 2.5,
        gridTemplateColumns: { xs: "1fr", sm: "repeat(2, 1fr)", md: "repeat(4, 1fr)" },
      }}
    >
      {metrics.map((m) => (
        <Box
          key={m.label}
          className="ts-card-lift"
          sx={{
            p: 3,
            borderRadius: 2.5,
            border: `1px solid ${identityColors.border}`,
            bgcolor: identityColors.paper,
          }}
        >
          <Typography
            component="p"
            sx={{
              fontSize: "clamp(2rem, 3.2vw, 2.75rem)",
              fontWeight: 650,
              letterSpacing: "-0.04em",
              lineHeight: 1.05,
              color: identityColors.primary,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {m.value}
          </Typography>
          <Typography variant="subtitle1" sx={{ mt: 1.25 }}>
            {m.label}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            {m.detail}
          </Typography>
        </Box>
      ))}
    </Box>
  );
}

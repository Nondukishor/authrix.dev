"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { Box, Typography } from "@mui/material";
import { useText } from "@identity/i18n/text";
import { identityColors } from "@identity/ui/tokens";
import BoltRounded from "@mui/icons-material/BoltRounded";
import PersonAddAltRounded from "@mui/icons-material/PersonAddAltRounded";
import HowToRegRounded from "@mui/icons-material/HowToRegRounded";
import LoginRounded from "@mui/icons-material/LoginRounded";
import KeyRounded from "@mui/icons-material/KeyRounded";
import PasswordRounded from "@mui/icons-material/PasswordRounded";
import ShieldRounded from "@mui/icons-material/ShieldRounded";
import FactCheckRounded from "@mui/icons-material/FactCheckRounded";
import HistoryRounded from "@mui/icons-material/HistoryRounded";
import LockRounded from "@mui/icons-material/LockRounded";
import TimerRounded from "@mui/icons-material/TimerRounded";
import ArrowForwardRounded from "@mui/icons-material/ArrowForwardRounded";
import VpnKeyRounded from "@mui/icons-material/VpnKeyRounded";
import PeopleAltRounded from "@mui/icons-material/PeopleAltRounded";
import InsightsRounded from "@mui/icons-material/InsightsRounded";
import DynamicFormRounded from "@mui/icons-material/DynamicFormRounded";
import LibraryBooksRounded from "@mui/icons-material/LibraryBooksRounded";
import AccountCircleRounded from "@mui/icons-material/AccountCircleRounded";
import GavelRounded from "@mui/icons-material/GavelRounded";
import TextFieldsRounded from "@mui/icons-material/TextFieldsRounded";
import VerifiedUserRounded from "@mui/icons-material/VerifiedUserRounded";
import RuleRounded from "@mui/icons-material/RuleRounded";
import CodeRounded from "@mui/icons-material/CodeRounded";
import InventoryRounded from "@mui/icons-material/InventoryRounded";
import PaletteRounded from "@mui/icons-material/PaletteRounded";

/**
 * Design previews for the planned Actions capability (Triggers, Forms, Library).
 * Nothing here executes, stores, or submits anything: each view explains the intended model
 * and links to controls that exist today.
 */

export type ActionsView = "triggers" | "forms" | "library";
type LinkTarget =
  | "authentication"
  | "security"
  | "users"
  | "activity"
  | "branding"
  | "actions"
  | "action-forms"
  | "action-library";
type Item = { icon: ReactNode; title: string; detail: string };
type Shortcut = Item & { target: LinkTarget };
type FlowStep = { label: string; highlight?: boolean };

const card = {
  borderRadius: "16px",
  border: `1px solid ${identityColors.border}`,
  bgcolor: identityColors.paper,
  boxShadow: identityColors.shadowCard,
} as const;

const iconTile = {
  display: "grid",
  placeItems: "center",
  width: 36,
  height: 36,
  flexShrink: 0,
  borderRadius: "10px",
  bgcolor: identityColors.primaryLight,
  color: identityColors.primary,
  "& .MuiSvgIcon-root": { fontSize: 20 },
} as const;

const plainList = { listStyle: "none", m: 0, p: 0 } as const;

/* ---------- content ---------- */

const triggers: { icon: ReactNode; name: string; when: string; uses: string[] }[] = [
  {
    icon: <PersonAddAltRounded />,
    name: "Pre-registration",
    when: "Before a new account is created",
    uses: ["Block disposable email domains", "Enforce invite-only sign-up"],
  },
  {
    icon: <HowToRegRounded />,
    name: "Post-registration",
    when: "After an account is created",
    uses: ["Provision the user in a downstream system", "Send a welcome event"],
  },
  {
    icon: <LoginRounded />,
    name: "Post-login",
    when: "After credentials are verified, before tokens are issued",
    uses: ["Add reviewed custom claims", "Require step-up MFA for risky sign-ins"],
  },
  {
    icon: <KeyRounded />,
    name: "Machine-to-machine token",
    when: "Before a client-credentials token is issued",
    uses: ["Restrict scopes per client", "Attach tenant metadata"],
  },
  {
    icon: <PasswordRounded />,
    name: "Post-password change",
    when: "After a user changes or resets a password",
    uses: ["Revoke sessions on other devices", "Notify a security inbox"],
  },
];

const formUses: Item[] = [
  {
    icon: <AccountCircleRounded />,
    title: "Progressive profiling",
    detail: "Ask for a job title or phone number on a later sign-in instead of at sign-up.",
  },
  {
    icon: <TextFieldsRounded />,
    title: "Custom sign-up fields",
    detail: "Collect workspace-specific details while the account is being created.",
  },
  {
    icon: <GavelRounded />,
    title: "Consent and policy capture",
    detail: "Record acceptance of a new policy version before the user continues.",
  },
  {
    icon: <VerifiedUserRounded />,
    title: "Verification prompts",
    detail: "Confirm a detail such as a recovery email before sensitive changes.",
  },
];

const fieldTypes = ["Text", "Email", "Phone", "Select", "Checkbox", "Date", "Hidden"];

const libraryKinds: Item[] = [
  {
    icon: <CodeRounded />,
    title: "Your actions",
    detail: "Actions written for this workspace, with drafts, deployed versions and history.",
  },
  {
    icon: <InventoryRounded />,
    title: "Reviewed integrations",
    detail: "Prebuilt actions from the curated catalog, installed after a permission and license review.",
  },
];

const triggerSafeguards: Item[] = [
  {
    icon: <LockRounded />,
    title: "Isolated runtime",
    detail: "Each action would run sandboxed per tenant, with no access to other workspaces.",
  },
  {
    icon: <FactCheckRounded />,
    title: "Reviewed before deploy",
    detail: "Changes would need an explicit review before they can affect a sign-in flow.",
  },
  {
    icon: <TimerRounded />,
    title: "Fail closed, time-boxed",
    detail: "An action that errors or times out would deny the flow rather than skip its checks.",
  },
  {
    icon: <ShieldRounded />,
    title: "Secrets stay server-side",
    detail: "Credentials an action needs would be stored encrypted and never shown in the browser.",
  },
];

const formSafeguards: Item[] = [
  {
    icon: <RuleRounded />,
    title: "Validated on the server",
    detail: "Every submitted value would be checked server-side, never trusted from the browser.",
  },
  {
    icon: <LockRounded />,
    title: "Hosted pages only",
    detail: "Forms would render on the workspace's hosted login pages, inside the same session checks.",
  },
  {
    icon: <AccountCircleRounded />,
    title: "Schema-bound storage",
    detail: "Answers would map to declared profile attributes instead of free-form data.",
  },
];

const librarySafeguards: Item[] = [
  {
    icon: <HistoryRounded />,
    title: "Pinned versions",
    detail: "A trigger would run one exact version; upgrades and rollbacks are explicit.",
  },
  {
    icon: <FactCheckRounded />,
    title: "Permission review",
    detail: "Installing an integration would show the data and network access it requests first.",
  },
  {
    icon: <GavelRounded />,
    title: "License checks",
    detail: "Third-party actions would carry their license and notices before they can be installed.",
  },
];

const views: Record<
  ActionsView,
  {
    icon: ReactNode;
    headline: string;
    intro: string;
    flowTitle: string;
    flowDetail: string;
    flowLabel: string;
    flow: FlowStep[];
    safeguards: Item[];
    today: Shortcut[];
  }
> = {
  triggers: {
    icon: <BoltRounded />,
    headline: "Customize identity flows with reviewed actions",
    intro:
      "Actions will let you run small, reviewed pieces of logic at defined points in sign-up, sign-in and token issuance — without weakening the checks the platform already enforces.",
    flowTitle: "Where an action runs",
    flowDetail:
      "Example: a post-login action runs after the user is verified and before any token leaves the server.",
    flowLabel: "Sign-in flow with a post-login action",
    flow: [
      { label: "User signs in" },
      { label: "Credentials and MFA verified" },
      { label: "Post-login action", highlight: true },
      { label: "Tokens issued" },
    ],
    safeguards: triggerSafeguards,
    today: [
      {
        target: "authentication",
        icon: <VpnKeyRounded />,
        title: "Authentication",
        detail: "Require MFA, verified email or terms acceptance at sign-in",
      },
      {
        target: "users",
        icon: <PeopleAltRounded />,
        title: "User Management",
        detail: "Review the people in this workspace",
      },
      {
        target: "security",
        icon: <ShieldRounded />,
        title: "Security",
        detail: "Authentication protections and recent security events",
      },
      {
        target: "activity",
        icon: <InsightsRounded />,
        title: "Activity",
        detail: "Audit sign-in and administrative events",
      },
    ],
  },
  forms: {
    icon: <DynamicFormRounded />,
    headline: "Collect what you need, when you need it",
    intro:
      "Forms will add hosted, no-code steps to identity flows — so you can ask users for extra details or consent at the right moment instead of all at sign-up.",
    flowTitle: "Where a form appears",
    flowDetail: "Example: after sign-in, a form asks for a missing profile detail before tokens are issued.",
    flowLabel: "Sign-in flow with a profile form step",
    flow: [
      { label: "User signs in" },
      { label: "Credentials and MFA verified" },
      { label: "Form: complete profile", highlight: true },
      { label: "Tokens issued" },
    ],
    safeguards: formSafeguards,
    today: [
      {
        target: "authentication",
        icon: <GavelRounded />,
        title: "Authentication",
        detail: "Require terms acceptance or a verified email at sign-in",
      },
      {
        target: "branding",
        icon: <PaletteRounded />,
        title: "Branding",
        detail: "Customize how hosted sign-in pages look",
      },
      {
        target: "actions",
        icon: <BoltRounded />,
        title: "Triggers",
        detail: "See where forms and actions plug into flows",
      },
    ],
  },
  library: {
    icon: <LibraryBooksRounded />,
    headline: "Every action, versioned in one place",
    intro:
      "The library will hold the actions you write and the reviewed integrations you install, with their versions — ready to bind to a trigger.",
    flowTitle: "Lifecycle of an action",
    flowDetail:
      "An action only affects a flow after it is reviewed, deployed as a fixed version, and bound to a trigger.",
    flowLabel: "Action lifecycle from draft to bound trigger",
    flow: [
      { label: "Draft" },
      { label: "Review" },
      { label: "Deploy version", highlight: true },
      { label: "Bind to a trigger" },
    ],
    safeguards: librarySafeguards,
    today: [
      {
        target: "actions",
        icon: <BoltRounded />,
        title: "Triggers",
        detail: "Planned points in a flow where actions run",
      },
      {
        target: "action-forms",
        icon: <DynamicFormRounded />,
        title: "Forms",
        detail: "Planned hosted steps that collect details",
      },
      {
        target: "activity",
        icon: <InsightsRounded />,
        title: "Activity",
        detail: "Audit sign-in and administrative events",
      },
    ],
  },
};

/* ---------- building blocks ---------- */

function SectionHeading({ id, title, detail }: { id: string; title: string; detail: string }) {
  return (
    <Box sx={{ mb: 2 }}>
      <Typography id={id} component="h2" sx={{ fontSize: 17, fontWeight: 700, color: identityColors.ink }}>
        {title}
      </Typography>
      <Typography sx={{ mt: 0.5, fontSize: 14, lineHeight: 1.55, color: identityColors.muted }}>
        {detail}
      </Typography>
    </Box>
  );
}

function PlannedChip() {
  const tx = useText();
  return (
    <Box
      component="span"
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: 0.75,
        px: 1.25,
        py: 0.375,
        borderRadius: "9999px",
        bgcolor: identityColors.warningLight,
        color: identityColors.warning,
        fontSize: 12,
        fontWeight: 650,
        whiteSpace: "nowrap",
      }}
    >
      <Box
        component="span"
        aria-hidden="true"
        sx={{ width: 6, height: 6, borderRadius: "50%", bgcolor: "currentColor" }}
      />
      {tx("Planned — not yet available")}
    </Box>
  );
}

function Banner({
  id,
  icon,
  headline,
  intro,
}: {
  id: string;
  icon: ReactNode;
  headline: string;
  intro: string;
}) {
  const tx = useText();
  return (
    <Box
      component="section"
      aria-labelledby={id}
      sx={{
        ...card,
        border: 0,
        p: { xs: 2.5, sm: 3.5 },
        color: identityColors.paper,
        bgcolor: identityColors.forest,
        backgroundImage: identityColors.ctaGradient,
      }}
    >
      <Box sx={{ display: "flex", alignItems: "flex-start", gap: 2, flexWrap: "wrap" }}>
        <Box
          aria-hidden="true"
          sx={{
            ...iconTile,
            width: 48,
            height: 48,
            borderRadius: "14px",
            bgcolor: "rgba(255,255,255,.12)",
            color: identityColors.mint,
            "& .MuiSvgIcon-root": { fontSize: 26 },
          }}
        >
          {icon}
        </Box>
        <Box sx={{ flex: "1 1 320px", minWidth: 0 }}>
          <Box
            component="span"
            sx={{
              display: "inline-flex",
              px: 1.25,
              py: 0.375,
              borderRadius: "9999px",
              bgcolor: "rgba(255,255,255,.12)",
              color: identityColors.mint,
              fontSize: 12,
              fontWeight: 650,
            }}
          >
            {tx("Planned — not yet available")}
          </Box>
          <Typography
            id={id}
            component="h2"
            sx={{ mt: 1.5, fontSize: { xs: 20, sm: 24 }, fontWeight: 700, letterSpacing: "-.01em" }}
          >
            {headline}
          </Typography>
          <Typography
            sx={{
              mt: 1,
              maxWidth: "44rem",
              fontSize: 15,
              lineHeight: 1.6,
              color: identityColors.onDarkMuted,
            }}
          >
            {intro}
          </Typography>
        </Box>
      </Box>
    </Box>
  );
}

function Flow({
  id,
  title,
  detail,
  label,
  steps,
}: {
  id: string;
  title: string;
  detail: string;
  label: string;
  steps: FlowStep[];
}) {
  const tx = useText();
  return (
    <Box component="section" aria-labelledby={id} sx={{ ...card, p: { xs: 2.5, sm: 3 } }}>
      <SectionHeading id={id} title={title} detail={detail} />
      <Box
        component="ol"
        aria-label={label}
        sx={{
          ...plainList,
          display: "flex",
          flexDirection: { xs: "column", md: "row" },
          alignItems: { xs: "stretch", md: "center" },
          gap: 1,
        }}
      >
        {steps.map((step, index) => (
          <Box
            component="li"
            key={step.label}
            sx={{
              display: "flex",
              flexDirection: { xs: "column", md: "row" },
              alignItems: "center",
              gap: 1,
              flex: { md: 1 },
              minWidth: 0,
            }}
          >
            <Box
              sx={{
                width: "100%",
                display: "flex",
                alignItems: "center",
                gap: 1,
                px: 1.5,
                py: 1.25,
                borderRadius: "12px",
                fontSize: 13.5,
                fontWeight: step.highlight ? 650 : 550,
                ...(step.highlight
                  ? {
                      border: `1.5px dashed ${identityColors.primary}`,
                      bgcolor: identityColors.primaryLight,
                      color: identityColors.primaryDark,
                    }
                  : {
                      border: `1px solid ${identityColors.border}`,
                      bgcolor: identityColors.surface,
                      color: identityColors.ink,
                    }),
              }}
            >
              <Box
                component="span"
                aria-hidden="true"
                sx={{
                  display: "grid",
                  placeItems: "center",
                  width: 22,
                  height: 22,
                  flexShrink: 0,
                  borderRadius: "50%",
                  fontSize: 11.5,
                  fontWeight: 700,
                  bgcolor: step.highlight ? identityColors.primary : identityColors.paper,
                  color: step.highlight ? identityColors.paper : identityColors.muted,
                  border: step.highlight ? 0 : `1px solid ${identityColors.border}`,
                }}
              >
                {index + 1}
              </Box>
              <Box component="span" sx={{ minWidth: 0 }}>
                {tx(step.label)}
              </Box>
            </Box>
            {index < steps.length - 1 ? (
              <ArrowForwardRounded
                aria-hidden="true"
                sx={{
                  flexShrink: 0,
                  fontSize: 18,
                  color: identityColors.disabled,
                  transform: { xs: "rotate(90deg)", md: "none" },
                }}
              />
            ) : null}
          </Box>
        ))}
      </Box>
    </Box>
  );
}

function ItemCards({ items }: { items: Item[] }) {
  const tx = useText();
  return (
    <Box
      component="ul"
      sx={{
        ...plainList,
        display: "grid",
        gap: 2,
        gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))",
      }}
    >
      {items.map((item) => (
        <Box component="li" key={item.title} sx={{ ...card, p: 2.25, display: "flex", gap: 1.5 }}>
          <Box aria-hidden="true" sx={iconTile}>
            {item.icon}
          </Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography component="h3" sx={{ fontSize: 15, fontWeight: 650, color: identityColors.ink }}>
              {tx(item.title)}
            </Typography>
            <Typography sx={{ mt: 0.25, fontSize: 13.5, lineHeight: 1.55, color: identityColors.muted }}>
              {tx(item.detail)}
            </Typography>
          </Box>
        </Box>
      ))}
    </Box>
  );
}

function Safeguards({ id, items }: { id: string; items: Item[] }) {
  const tx = useText();
  return (
    <Box component="section" aria-labelledby={id} sx={{ ...card, p: { xs: 2.5, sm: 3 } }}>
      <SectionHeading
        id={id}
        title={tx("Safeguards in the design")}
        detail={tx("These constraints are part of the plan from the start, not added later.")}
      />
      <Box
        component="ul"
        sx={{
          ...plainList,
          display: "grid",
          gap: 2.5,
          gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))",
        }}
      >
        {items.map((item) => (
          <Box component="li" key={item.title} sx={{ display: "flex", gap: 1.5 }}>
            <Box aria-hidden="true" sx={iconTile}>
              {item.icon}
            </Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography component="h3" sx={{ fontSize: 14.5, fontWeight: 650, color: identityColors.ink }}>
                {tx(item.title)}
              </Typography>
              <Typography sx={{ mt: 0.25, fontSize: 13.5, lineHeight: 1.55, color: identityColors.muted }}>
                {tx(item.detail)}
              </Typography>
            </Box>
          </Box>
        ))}
      </Box>
    </Box>
  );
}

function Shortcuts({
  id,
  items,
  sectionHref,
}: {
  id: string;
  items: Shortcut[];
  sectionHref: (target: LinkTarget) => string;
}) {
  const tx = useText();
  return (
    <Box component="section" aria-labelledby={id}>
      <SectionHeading
        id={id}
        title={tx("Available today")}
        detail={tx("Until this ships, these pages cover the most common needs.")}
      />
      <Box
        component="ul"
        sx={{
          ...plainList,
          display: "grid",
          gap: 1.5,
          gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))",
        }}
      >
        {items.map((item) => (
          <li key={item.target}>
            <Box
              component={Link}
              href={sectionHref(item.target)}
              sx={{
                ...card,
                boxShadow: "none",
                height: "100%",
                display: "flex",
                alignItems: "center",
                gap: 1.5,
                p: 2,
                minHeight: 72,
                textDecoration: "none",
                color: identityColors.ink,
                transition: "border-color 150ms ease, box-shadow 150ms ease",
                "&:hover": { borderColor: identityColors.primary, boxShadow: identityColors.shadowCard },
                "&:hover .actions-arrow": { color: identityColors.primary, transform: "translateX(2px)" },
                "&:focus-visible": { outline: `2px solid ${identityColors.primary}`, outlineOffset: 2 },
                "@media (prefers-reduced-motion: reduce)": {
                  transition: "none",
                  "& .actions-arrow": { transition: "none" },
                },
              }}
            >
              <Box aria-hidden="true" sx={iconTile}>
                {item.icon}
              </Box>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography sx={{ fontSize: 14.5, fontWeight: 650 }}>{tx(item.title)}</Typography>
                <Typography sx={{ fontSize: 13, lineHeight: 1.45, color: identityColors.muted }}>
                  {tx(item.detail)}
                </Typography>
              </Box>
              <ArrowForwardRounded
                className="actions-arrow"
                aria-hidden="true"
                sx={{
                  fontSize: 18,
                  color: identityColors.disabled,
                  transition: "transform 150ms ease, color 150ms ease",
                }}
              />
            </Box>
          </li>
        ))}
      </Box>
    </Box>
  );
}

/* ---------- view-specific sections ---------- */

function TriggerCards() {
  const tx = useText();
  return (
    <Box component="section" aria-labelledby="actions-triggers">
      <Box
        sx={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: 2,
          flexWrap: "wrap",
        }}
      >
        <SectionHeading
          id="actions-triggers"
          title={tx("Planned triggers")}
          detail={tx("Each trigger is a fixed point in a flow. Actions cannot run anywhere else.")}
        />
        <PlannedChip />
      </Box>
      <Box
        component="ul"
        sx={{
          ...plainList,
          display: "grid",
          gap: 2,
          gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))",
        }}
      >
        {triggers.map((trigger) => (
          <Box
            component="li"
            key={trigger.name}
            sx={{ ...card, p: 2.25, display: "flex", flexDirection: "column", gap: 1.5 }}
          >
            <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
              <Box aria-hidden="true" sx={iconTile}>
                {trigger.icon}
              </Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography component="h3" sx={{ fontSize: 15, fontWeight: 650, color: identityColors.ink }}>
                  {tx(trigger.name)}
                </Typography>
                <Typography sx={{ fontSize: 13, lineHeight: 1.45, color: identityColors.muted }}>
                  {tx(trigger.when)}
                </Typography>
              </Box>
            </Box>
            <Box sx={{ borderTop: `1px solid ${identityColors.border}`, pt: 1.25 }}>
              <Typography
                component="p"
                sx={{
                  fontSize: 11.5,
                  fontWeight: 700,
                  letterSpacing: ".06em",
                  textTransform: "uppercase",
                  color: identityColors.muted,
                }}
              >
                {tx("Example uses")}
              </Typography>
              <Box
                component="ul"
                sx={{ m: 0, mt: 0.75, pl: 2.25, color: identityColors.ink, fontSize: 13.5, lineHeight: 1.6 }}
              >
                {trigger.uses.map((use) => (
                  <li key={use}>{tx(use)}</li>
                ))}
              </Box>
            </Box>
          </Box>
        ))}
      </Box>
    </Box>
  );
}

function FormUses() {
  const tx = useText();
  return (
    <Box component="section" aria-labelledby="actions-form-uses">
      <Box
        sx={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: 2,
          flexWrap: "wrap",
        }}
      >
        <SectionHeading
          id="actions-form-uses"
          title={tx("What forms are for")}
          detail={tx("Short, focused steps — each form asks only for what the flow needs.")}
        />
        <PlannedChip />
      </Box>
      <ItemCards items={formUses} />
      <Box sx={{ ...card, boxShadow: "none", mt: 2, p: 2.25 }}>
        <Typography
          component="h3"
          sx={{
            fontSize: 11.5,
            fontWeight: 700,
            letterSpacing: ".06em",
            textTransform: "uppercase",
            color: identityColors.muted,
          }}
        >
          {tx("Planned field types")}
        </Typography>
        <Box component="ul" sx={{ ...plainList, mt: 1.25, display: "flex", flexWrap: "wrap", gap: 1 }}>
          {fieldTypes.map((field) => (
            <Box
              component="li"
              key={field}
              sx={{
                px: 1.25,
                py: 0.5,
                borderRadius: "8px",
                border: `1px solid ${identityColors.border}`,
                bgcolor: identityColors.surface,
                fontSize: 13,
                fontWeight: 550,
                color: identityColors.ink,
              }}
            >
              {tx(field)}
            </Box>
          ))}
        </Box>
      </Box>
    </Box>
  );
}

function LibraryContents() {
  const tx = useText();
  return (
    <Box component="section" aria-labelledby="actions-library-contents">
      <Box
        sx={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: 2,
          flexWrap: "wrap",
        }}
      >
        <SectionHeading
          id="actions-library-contents"
          title={tx("What the library will hold")}
          detail={tx("Two kinds of actions, managed the same way.")}
        />
        <PlannedChip />
      </Box>
      <ItemCards items={libraryKinds} />
      <Box
        role="status"
        sx={{
          mt: 2,
          p: { xs: 3, sm: 4 },
          borderRadius: "16px",
          border: `1.5px dashed ${identityColors.border}`,
          bgcolor: identityColors.background,
          textAlign: "center",
        }}
      >
        <Box aria-hidden="true" sx={{ ...iconTile, mx: "auto", width: 44, height: 44, borderRadius: "12px" }}>
          <LibraryBooksRounded />
        </Box>
        <Typography sx={{ mt: 1.5, fontSize: 15, fontWeight: 650, color: identityColors.ink }}>
          {tx("Your library is empty")}
        </Typography>
        <Typography
          sx={{
            mt: 0.5,
            mx: "auto",
            maxWidth: "28rem",
            fontSize: 13.5,
            lineHeight: 1.55,
            color: identityColors.muted,
          }}
        >
          {tx("Creating and installing actions will open here when Actions becomes available.")}
        </Typography>
      </Box>
    </Box>
  );
}

const viewSections: Record<ActionsView, () => ReactNode> = {
  triggers: () => <TriggerCards />,
  forms: () => <FormUses />,
  library: () => <LibraryContents />,
};

export function ActionsPreview({
  view,
  sectionHref,
}: {
  view: ActionsView;
  sectionHref: (target: LinkTarget) => string;
}) {
  const tx = useText();
  const content = views[view];
  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 3 }}>
      <Banner
        id={`actions-${view}-overview`}
        icon={content.icon}
        headline={tx(content.headline)}
        intro={tx(content.intro)}
      />
      <Flow
        id={`actions-${view}-flow`}
        title={tx(content.flowTitle)}
        detail={tx(content.flowDetail)}
        label={tx(content.flowLabel)}
        steps={content.flow}
      />
      {viewSections[view]()}
      <Safeguards id={`actions-${view}-safeguards`} items={content.safeguards} />
      <Shortcuts id={`actions-${view}-today`} items={content.today} sectionHref={sectionHref} />
    </Box>
  );
}

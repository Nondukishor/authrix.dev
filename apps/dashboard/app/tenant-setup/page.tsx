import { landingUrl } from "@identity/ui/utils/urls";
import { useText } from "@identity/i18n/text";
import { identityColors } from "@identity/ui/tokens";
import { Box } from "@mui/material";
import type { Metadata } from "next";
import { BrandMark } from "@identity/ui/components/brand-mark";

export const metadata: Metadata = { title: "Tenant setup" };

const steps = [
  {
    number: "01",
    title: "Open API documentation",
    description:
      "Use the protected provisioning API from a trusted operator environment. Tenant creation requires the operatorBearer authorization scheme.",
  },
  {
    number: "02",
    title: "Create a tenant and workspace",
    description:
      "Call POST /v1/tenants with a unique slug, then POST /v1/realms (the API route for creating a workspace) using the returned tenant ID.",
  },
  {
    number: "03",
    title: "Set up organization access",
    description:
      "Create the first organization and users, then grant appropriate roles through the tenant's organization-scoped administration APIs.",
  },
];

export default function TenantSetupPage() {
  const tx = useText();

  return (
    <Box component="main" sx={{"minHeight":"100vh","backgroundColor":identityColors.background}}>
      <Box component="header" sx={{"mx":"auto","display":"flex","maxWidth":"64rem","alignItems":"center","justifyContent":"space-between","px":3,"py":3,"@media (min-width:1200px)":{"px":5}}}>
        <Box component="a" aria-label={tx("Identity home")} sx={{"borderRadius":"4px"}} href={landingUrl()}>
          <BrandMark />
        </Box>
        <Box component="a"
          sx={{"display":"inline-flex","minHeight":5.5,"alignItems":"center","borderRadius":"8px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"px":2,"fontWeight":500,"color":identityColors.primary,"transition":"color 150ms, background-color 150ms, border-color 150ms","&:hover":{"backgroundColor":identityColors.background}}}
          href="/swagger-ui/"
        >
          {tx("API documentation")}</Box>
      </Box>

      <Box component="section" sx={{"mx":"auto","maxWidth":"64rem","px":3,"pb":8,"pt":4,"@media (min-width:1200px)":{"px":5,"pt":7}}}>
        <Box component="p" sx={{"fontSize":"0.875rem","fontWeight":600,"textTransform":"uppercase","letterSpacing":"0.18em","color":identityColors.primaryDark}}>
          {tx("Operator provisioning")}</Box>
        <Box component="h1" sx={{"mt":2,"maxWidth":"48rem","fontSize":"2.25rem","fontWeight":600,"lineHeight":1.25,"letterSpacing":"-.025em","color":identityColors.ink,"@media (min-width:600px)":{"fontSize":"3rem"}}}>
          {tx("Provision an isolated tenant")}</Box>
        <Box component="p" sx={{"mt":2.5,"maxWidth":"48rem","fontSize":"1.125rem","lineHeight":"2rem","color":identityColors.muted}}>
          {tx("Use this protected workflow only when you need an independently operated tenant. It is separate from workspace owner signup, which creates a tenant and owner account through the guided Get started flow.")}</Box>

        <Box component="ol" sx={{"mt":5,"display":"grid","gap":2,"@media (min-width:900px)":{"gridTemplateColumns":"repeat(3, minmax(0, 1fr))"}}}>
          {steps.map((step) => (
            <Box component="li"
              sx={{"minWidth":0,"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":3,"boxShadow":"0 1px 2px 0 rgb(0 0 0 / .05)"}}
              key={step.number}
            >
              <Box component="p" sx={{"fontSize":"0.875rem","fontWeight":600,"letterSpacing":"0.12em","color":identityColors.primaryDark}}>
                {tx("STEP ")}{step.number}
              </Box>
              <Box component="h2" sx={{"mt":2,"fontSize":"1.125rem","fontWeight":600,"color":identityColors.ink}}>{tx(step.title)}</Box>
              <Box component="p" sx={{"mt":1.5,"fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.muted}}>{step.description}</Box>
            </Box>
          ))}
        </Box>

        <Box component="aside"
          aria-labelledby="security-note-title"
          sx={{"mt":3,"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.warning,"backgroundColor":identityColors.warningLight,"p":2.5,"@media (min-width:600px)":{"p":3}}}
        >
          <Box component="h2" sx={{"fontSize":"1rem","fontWeight":600,"color":identityColors.warning}} id="security-note-title">
            {tx("Keep operator credentials private")}</Box>
          <Box component="p" sx={{"mt":1,"fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.warning}}>
            {tx("This guide never asks for or stores your operator token. The tenant API requires the configured operator bearer credential; use it only from a trusted local setup environment, and never put it in a customer account or share it.")}</Box>
        </Box>

        <Box component="aside" sx={{"mt":3,"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.primaryLight,"p":2.5,"@media (min-width:600px)":{"p":3}}} aria-labelledby="owner-workspace-title">
          <Box component="p" sx={{"fontSize":"0.875rem","fontWeight":600,"textTransform":"uppercase","letterSpacing":"0.14em","color":identityColors.success}}>{tx("Workspace owners")}</Box>
          <Box component="h2" sx={{"mt":1,"fontSize":"1.25rem","fontWeight":600,"color":identityColors.ink}} id="owner-workspace-title">{tx("Need to manage users or add a workspace?")}</Box>
          <Box component="p" sx={{"mt":1,"maxWidth":"48rem","fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.ink}}>
            {tx("Create or sign in to your workspace first. After email verification, open its Administration page to invite users and add workspaces inside that tenant. These actions never create a separate tenant.")}</Box>
          <Box component="a" sx={{"mt":2,"display":"inline-flex","minHeight":5.5,"alignItems":"center","borderRadius":"12px","backgroundColor":identityColors.primary,"px":2,"fontWeight":600,"color":identityColors.paper,"transition":"color 150ms, background-color 150ms, border-color 150ms","&:hover":{"backgroundColor":identityColors.primaryDark}}} href={landingUrl("/pricing")}>
            {tx("Create a workspace")}</Box>
        </Box>

        <Box component="div" sx={{"mt":4,"display":"flex","flexDirection":"column","gap":1.5,"@media (min-width:600px)":{"flexDirection":"row"}}}>
          <Box component="a"
            sx={{"display":"inline-flex","minHeight":6,"alignItems":"center","justifyContent":"center","borderRadius":"12px","backgroundColor":identityColors.primary,"px":2.5,"py":1.5,"fontWeight":600,"color":identityColors.paper,"transition":"color 150ms, background-color 150ms, border-color 150ms","&:hover":{"backgroundColor":identityColors.primaryDark}}}
            href="/swagger-ui/"
          >
            {tx("Open protected provisioning API")}</Box>
          <Box component="a"
            sx={{"display":"inline-flex","minHeight":6,"alignItems":"center","justifyContent":"center","borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"px":2.5,"py":1.5,"fontWeight":600,"color":identityColors.primary,"transition":"color 150ms, background-color 150ms, border-color 150ms","&:hover":{"backgroundColor":identityColors.background}}}
            href={landingUrl()}
          >
            {tx("Back to Identity")}</Box>
        </Box>

        <Box component="p" sx={{"mt":4,"maxWidth":"48rem","fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.muted}}>
          {tx("Already have a workspace? Use its verified email sign-in link, then select Administration. The workspace owner can invite users and create additional workspaces only within that tenant.")}</Box>
      </Box>
    </Box>
  );
}

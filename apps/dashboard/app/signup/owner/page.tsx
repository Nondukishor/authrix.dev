import { landingUrl } from "@identity/ui/utils/urls";
import { getText } from "@identity/i18n/server";
import { identityColors } from "@identity/ui/tokens";
import { Box } from "@mui/material";
import type { Metadata } from "next";
import { OwnerSignupForm } from "@/app/components/owner-signup-form";

export const metadata: Metadata = { title: "Create your owner account" };

type Props = {
  searchParams: Promise<{ plan?: string | string[] }>;
};

const planNames: Record<string, string> = {
  free: "Free",
  essentials: "Essentials",
  professional: "Professional",
  enterprise: "Enterprise",
};

export default async function OwnerSignupPage({ searchParams }: Props) {
  const tx = await getText();

  const query = await searchParams;
  const requestedPlan = typeof query.plan === "string" ? query.plan : "free";
  const plan = Object.hasOwn(planNames, requestedPlan) ? requestedPlan : "free";

  return (
    <Box component="main" sx={{"display":"grid","minHeight":"100vh","backgroundColor":identityColors.background,"@media (min-width:1200px)":{"gridTemplateColumns":"0.9fr 1.1fr"}}}>
      <Box component="aside" sx={{"position":"relative","display":"none","flexDirection":"column","justifyContent":"space-between","overflow":"hidden","backgroundColor":identityColors.forest,"p":5,"color":identityColors.paper,"@media (min-width:1200px)":{"display":"flex"},"@media (min-width:1536px)":{"p":7}}}>
        <Box component="div" sx={{"position":"absolute","right":-18,"top":-10,"width":48,"height":48,"borderRadius":"9999px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.onDarkDivider}} />
        <Box component="div" sx={{"position":"absolute","right":-7,"top":6,"width":32,"height":32,"borderRadius":"9999px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.onDarkDivider}} />
        <Box component="a" aria-label={tx("Identity home")} sx={{"position":"relative","borderRadius":"4px","color":"inherit","textDecoration":"none"}} href={landingUrl()}>
          <Box component="span" sx={{"fontSize":"1.25rem","fontWeight":600,"letterSpacing":"-.025em"}}>{tx("Identity")}</Box>
        </Box>
        <Box component="div" sx={{"position":"relative","maxWidth":"32rem","py":8}}>
          <Box component="p" sx={{"fontSize":"0.875rem","fontWeight":600,"textTransform":"uppercase","letterSpacing":"0.16em","color":identityColors.mint}}>
            {tx("Your workspace starts here")}</Box>
          <Box component="p" sx={{"mt":2.5,"fontSize":"2.25rem","fontWeight":600,"lineHeight":1.25,"letterSpacing":"-.025em","@media (min-width:1536px)":{"fontSize":"3rem"}}}>
            {tx("Everything your application needs to manage identity.")}</Box>
          <Box component="p" sx={{"mt":2.5,"fontSize":"1rem","lineHeight":"1.75rem","color":identityColors.border}}>
            {tx("Set up an owner workspace, organize your applications, and shape the sign-in experience around your product.")}</Box>
          <Box component="div" sx={{"mt":5,"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.onDarkDivider,"backgroundColor":"rgba(255, 255, 255, 0.05)","p":2.5,"backdropFilter":"blur(8px)"}}>
            <Box component="p" sx={{"fontSize":"0.75rem","fontWeight":600,"textTransform":"uppercase","letterSpacing":"0.12em","color":identityColors.mint}}>
              {tx("Selected package")}</Box>
            <Box component="p" sx={{"mt":1,"fontSize":"1.25rem","fontWeight":600}}>{planNames[plan]}</Box>
            <Box component="p" sx={{"mt":0.5,"fontSize":"0.875rem","color":identityColors.border}}>{tx("Package selection · billing is not configured")}</Box>
          </Box>
        </Box>
        <Box component="p" sx={{"position":"relative","fontSize":"0.75rem","color":identityColors.muted}}>{tx("Identity Platform · Owner onboarding preview")}</Box>
      </Box>

      <Box component="section" sx={{"display":"flex","minWidth":0,"alignItems":"center","justifyContent":"center","backgroundColor":identityColors.background,"px":2.5,"py":5,"@media (min-width:600px)":{"px":4},"@media (min-width:1200px)":{"px":6}}}>
        <Box component="div" sx={{"width":"100%","maxWidth":"36rem"}}>
          <Box component="div" sx={{"mb":4,"display":"flex","alignItems":"center","justifyContent":"space-between","gap":2,"@media (min-width:1200px)":{"display":"none"}}}>
            <Box component="a" aria-label={tx("Identity home")} sx={{"borderRadius":"4px","fontSize":"1.25rem","fontWeight":600,"color":identityColors.ink,"textDecoration":"none"}} href={landingUrl()}>
              {tx("Identity")}</Box>
            <Box component="a" sx={{"fontSize":"0.875rem","fontWeight":500,"color":identityColors.primary,"&:hover":{"textDecoration":"underline"}}} href={landingUrl("/pricing")}>
              {tx("Change plan")}</Box>
          </Box>
          <Box component="p" sx={{"fontSize":"0.875rem","fontWeight":600,"textTransform":"uppercase","letterSpacing":"0.15em","color":identityColors.primaryDark}}>
            {tx("Owner account")}</Box>
          <Box component="h1" sx={{"mt":1.5,"fontSize":"1.875rem","fontWeight":600,"letterSpacing":"-.025em","color":identityColors.ink,"@media (min-width:600px)":{"fontSize":"2.25rem"}}}>
            {tx("Create your workspace")}</Box>
          <Box component="p" sx={{"mt":1.5,"fontSize":"1rem","lineHeight":"1.75rem","color":identityColors.muted}}>
            {tx("Create an owner account and workspace. Verify your email before signing in.")}</Box>
          <OwnerSignupForm plan={plan} planName={planNames[plan]} />
          <Box component="p" sx={{"mt":3,"textAlign":"center","fontSize":"0.875rem","color":identityColors.muted}}>
            {tx("Joining an existing organization? Ask its administrator for your sign-in link.")}</Box>
          <Box component="p" sx={{"mt":1.5,"textAlign":"center","fontSize":"0.875rem","color":identityColors.muted}}>
            {tx("Already have a workspace?")}{tx(" ")}
            <Box component="a" sx={{"fontWeight":600,"color":identityColors.primary,"textUnderlineOffset":"4px","&:hover":{"textDecoration":"underline"}}} href="/buyer-login">
              {tx("Sign in as its owner")}</Box>
          </Box>
          <Box component="p" sx={{"mt":2.5,"textAlign":"center","fontSize":"0.75rem","color":identityColors.muted}}>
            <Box component="a" sx={{"&:hover":{"textDecoration":"underline"}}} href={landingUrl("/pricing")}>{tx("Back to plans")}</Box>
            <span aria-hidden="true"> {tx("· ")}</span>
            <Box component="a" sx={{"&:hover":{"textDecoration":"underline"}}} href={landingUrl()}>{tx("Home")}</Box>
          </Box>
        </Box>
      </Box>
    </Box>
  );
}

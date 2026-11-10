import { getText } from "@identity/i18n/server";
import { identityColors } from "@identity/ui/tokens";
import { Box } from "@mui/material";
import type { Metadata } from "next";
import { AuthShell } from "@/app/components/auth-shell";
import { LoginForm } from "@/app/components/login-form";
import { getLoginConfig, type LoginConfig } from "@/lib/identity-api";

export const metadata: Metadata = { title: "Sign in" };

type Props = {
  searchParams: Promise<{ return_to?: string | string[] }>;
};

export default async function LoginPage({ searchParams }: Props) {
  const tx = await getText();

  const query = await searchParams;
  const returnTo =
    (typeof query.return_to === "string" && query.return_to) ||
    (process.env.SELF_SIGNUP_REALM
      ? `/realms/${process.env.SELF_SIGNUP_REALM}/console/account`
      : "");

  let config: LoginConfig | null = null;
  let configError = "";
  if (returnTo) {
    try {
      config = await getLoginConfig(returnTo);
    } catch (error) {
      configError = error instanceof Error ? error.message : "Identity service is unavailable.";
    }
  }

  return (
    <AuthShell
      eyebrow={tx("ACCOUNT ACCESS")}
      title={tx("Sign in")}
      description={tx(config?.branding.welcome_message ?? "Use your account credentials or a passkey to continue to your organization.")}
      brandName={config?.branding.brand_name ?? "Identity"}
      primaryColor={config?.branding.primary_color ?? identityColors.primary}
      brandLogo={config?.branding.logo_url ?? null}
    >
      {config ? (
        <LoginForm returnTo={returnTo} config={config} />
      ) : (
        <Box component="div" sx={{"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.warning,"backgroundColor":identityColors.warningLight,"p":2,"fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.warning}} role="alert">
          {returnTo
            ? `Unable to prepare sign-in: ${configError}`
            : tx("Open sign-in from your organization's account page so we can identify the correct workspace.")}
        </Box>
      )}
    </AuthShell>
  );
}

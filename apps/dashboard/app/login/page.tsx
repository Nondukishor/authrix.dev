import { getText } from "@identity/i18n/server";
import { withOverrides } from "@identity/i18n/text";
import { landingUrl } from "@identity/ui/utils/urls";
import { identityColors } from "@identity/ui/tokens";
import { Alert, Box, Button } from "@mui/material";
import type { Metadata } from "next";
import { AuthShell } from "@/app/components/auth-shell";
import { BuyerLoginForm } from "@/app/components/buyer-login-form";
import { LoginForm } from "@/app/components/login-form";
import { getLoginConfig, type LoginConfig } from "@/lib/identity-api";

export const metadata: Metadata = { title: "Sign in" };

type Props = {
  searchParams: Promise<{ return_to?: string | string[] }>;
};

export default async function LoginPage({ searchParams }: Props) {
  const baseText = await getText();
  const query = await searchParams;
  const hasReturnTo = Object.hasOwn(query, "return_to");
  const returnTo = typeof query.return_to === "string" ? query.return_to : "";
  const invalidReturnTo = hasReturnTo && !returnTo;

  let config: LoginConfig | null = null;
  let configError = "";
  if (returnTo) {
    try {
      config = await getLoginConfig(returnTo);
    } catch (error) {
      configError = error instanceof Error ? error.message : "Identity service is unavailable.";
    }
  }

  const tx = withOverrides(baseText, config?.messages);
  const buyerLogin = !hasReturnTo;
  return (
    <>
      {config?.branding.custom_css ? (
        <style dangerouslySetInnerHTML={{ __html: config.branding.custom_css }} />
      ) : null}
      <AuthShell
        eyebrow={tx("ACCOUNT ACCESS")}
        title={tx(buyerLogin ? "Sign in to your workspace" : "Sign in")}
        description={tx(
          config?.branding.welcome_message ??
            (buyerLogin
              ? "Use the verified work email and password you chose when creating your workspace. After sign-in, choose which workspace to open."
              : "Use your account credentials or a passkey to continue to your organization."),
        )}
        brandName={config?.branding.brand_name ?? "Identity"}
        primaryColor={config?.branding.primary_color ?? identityColors.primary}
        brandLogo={config?.branding.logo_url ?? null}
        faviconUrl={config?.branding.favicon_url ?? null}
        backgroundColor={config?.branding.background_color ?? null}
      >
      {buyerLogin ? (
        <>
          <BuyerLoginForm />
          <Box component="p" sx={{ mt: 2.5, fontSize: "0.75rem", lineHeight: "1.25rem", color: identityColors.muted }}>
            {tx("Your workspace list is limited to the signed-in account's tenant. If you have separate accounts in different tenants, sign in with the account for the tenant you want.")}
          </Box>
          <Box sx={{ mt: 3, pt: 2, borderTop: 1, borderColor: "divider", textAlign: "center" }}>
            <Box component="span" sx={{ fontSize: "0.875rem", color: identityColors.muted }}>
              {tx("Need a workspace? ")}
            </Box>{" "}
            <Button href={landingUrl("/pricing")} size="small">
              {tx("Choose a plan")}
            </Button>
          </Box>
        </>
      ) : config ? (
        <LoginForm returnTo={returnTo} config={config} />
      ) : (
        <Alert severity="warning" role="alert">
          {invalidReturnTo
            ? tx("Open sign-in from your organization's account page so we can identify the correct workspace.")
            : configError
              ? `${tx("Unable to prepare sign-in")}: ${configError}`
              : tx("Open sign-in from your organization's account page so we can identify the correct workspace.")}
        </Alert>
      )}
    </AuthShell>
    </>
  );
}

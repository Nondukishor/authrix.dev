import { useText } from "@identity/i18n/text";
import { TextField } from "@mui/material";
import { BrowserForm } from "./browser-form";
import { PasswordField } from "./password-field";

export function BuyerLoginForm() {
  const tx = useText();

  return <BrowserForm action="/browser/buyer-login" sx={{ mt: 3, gap: 3, alignItems: "stretch" }} submitLabel={tx("Sign in and choose workspace")}>
    <TextField
      id="buyer-email"
      name="email"
      label={tx("Work email")}
      type="email"
      autoComplete="email"
      autoFocus
      required
      fullWidth
      slotProps={{ inputLabel: { shrink: true }, htmlInput: { maxLength: 254, autoCapitalize: "none", spellCheck: false } }}
    />
    <PasswordField
      id="buyer-password"
      name="password"
      label={tx("Password")}
      autoComplete="current-password"
      required
      fullWidth
      slotProps={{ inputLabel: { shrink: true }, htmlInput: { maxLength: 1024 } }}
    />
  </BrowserForm>;
}

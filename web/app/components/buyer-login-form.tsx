import { TextField } from "@mui/material";
import { BrowserForm } from "./browser-form";

export function BuyerLoginForm() {
  return <BrowserForm action="/browser/buyer-login" sx={{ mt: 3, gap: 3, alignItems: "stretch" }} submitLabel="Sign in and choose workspace">
    <TextField
      id="buyer-email"
      name="email"
      label="Work email"
      type="email"
      autoComplete="email"
      autoFocus
      required
      fullWidth
      slotProps={{ inputLabel: { shrink: true }, htmlInput: { maxLength: 254, autoCapitalize: "none", spellCheck: false } }}
    />
    <TextField
      id="buyer-password"
      name="password"
      label="Password"
      type="password"
      autoComplete="current-password"
      required
      fullWidth
      slotProps={{ inputLabel: { shrink: true }, htmlInput: { maxLength: 1024 } }}
    />
  </BrowserForm>;
}

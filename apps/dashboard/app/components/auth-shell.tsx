import { useText } from "@identity/i18n/text";
import { AuthShell as SharedAuthShell, type AuthShellProps } from "@identity/ui/components/auth-shell";

export { contrastTextColor } from "@identity/ui/utils/color";

/** Dashboard sign-in layout: translates registered copy, then renders the shared shell. */
export function AuthShell({
  eyebrow,
  title,
  description,
  brandName = "Identity",
  ...rest
}: Omit<AuthShellProps, "eyebrow" | "title" | "description" | "tagline"> & {
  eyebrow: string;
  title: string;
  description: string;
}) {
  const tx = useText();
  return (
    <SharedAuthShell
      {...rest}
      eyebrow={eyebrow}
      title={tx(title)}
      description={tx(description)}
      brandName={tx(brandName)}
      tagline={
        <>
          {tx("One account.")}
          <br />
          {tx("Simple access.")}
        </>
      }
    />
  );
}

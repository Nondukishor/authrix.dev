import { identityColors } from "../tokens";

/** Pick black or white text for the best WCAG contrast against a `#RRGGBB` background. */
export function contrastTextColor(color: string): "#000000" | "#FFFFFF" {
  const valid = /^#[0-9A-Fa-f]{6}$/.test(color) ? color.slice(1) : identityColors.primary.slice(1);
  const [r = 0, g = 0, b = 0] = [0, 2, 4]
    .map((offset) => Number.parseInt(valid.slice(offset, offset + 2), 16) / 255)
    .map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const whiteContrast = 1.05 / (luminance + 0.05);
  const blackContrast = (luminance + 0.05) / 0.05;
  return blackContrast >= whiteContrast ? "#000000" : "#FFFFFF";
}

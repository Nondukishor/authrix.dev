// Server-safe barrel. Client components carry their own "use client" directive.
export { identityTheme, identityBrand } from "./theme/theme";
export { identityColors, type IdentityColors } from "./tokens";
export { contrastTextColor } from "./utils/color";
export {
  parseApiErrorResponse,
  normalizeClientError,
  type NormalizedError,
  type ErrorSeverity,
} from "./utils/errors";
export { siteUrls, landingUrl, dashboardUrl } from "./utils/urls";
export { ThemeProvider, type SupportedLocale } from "./components/theme-provider";
export {
  LanguageBarSpacer,
  LanguageSwitcher,
  LANGUAGE_BAR_HEIGHT,
  type LocaleOption,
} from "./components/language-switcher";
export { AppLink } from "./components/app-link";
export { BrandMark } from "./components/brand-mark";
export {
  AuthShell,
  type AuthShellProps,
  type LoginPageType,
  type LoginThemeLayout,
} from "./components/auth-shell";
export { SiteHeader, type NavItem } from "./components/site-header";
export { SiteFooter, type FooterGroup } from "./components/site-footer";
export { PageHeader } from "./components/page-header";
export { SectionHeading } from "./components/section-heading";
export { FeatureCard } from "./components/feature-card";
export { PricingCard, type PricingPlan } from "./components/pricing-card";
export { StatCard } from "./components/stat-card";
export { EmptyState } from "./components/empty-state";
export { ErrorState, type ErrorStateProps } from "./components/error-state";
export { StatusChip, type Status } from "./components/status-chip";
export { CopyField } from "./components/copy-field";
export { ConfirmDialog } from "./components/confirm-dialog";
export { CodeBlock } from "./components/code-block";
export { SideNav, type SideNavSection } from "./components/side-nav";
export { VisuallyHidden } from "./components/visually-hidden";

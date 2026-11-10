# Shared identity UI theme

`packages/ui/src/tokens/design-tokens.json` is the source for the emerald palette. `packages/ui/src/theme/theme.ts` maps it to the MUI theme that `@identity/ui/components/theme-provider` applies in both apps (`apps/landing`, `apps/dashboard`): primary, mint secondary, neutral surfaces, text, borders, and semantic feedback colors. Components and SVG charts read the same semantic colors through `@identity/ui/tokens`.

Use MUI palette names in new `sx` styles (`primary.main`, `background.paper`, `text.secondary`, `divider`). For SVG, native inline styles, or branding defaults, import `identityColors`. Keep buyer-provided sign-in branding dynamic. Do not replace configured customer colors with platform defaults.

The default UI uses white and pale green surfaces, emerald actions, and forest green marketing/authentication panels. Warning and destructive actions retain amber/red meaning. Inputs retain MUI's standard outlines and focus behavior.

Rust-rendered fallback pages use native HTML, not React. Their CSS aliases are generated from the same palette with:

```sh
node scripts/sync-design-tokens.mjs
```

Run that command after editing the source palette and rebuild the API to embed the changed fallback CSS. The generated blocks at the end of `login.css` and `console.css` must not be edited manually.

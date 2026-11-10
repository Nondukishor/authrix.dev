import { readFileSync, writeFileSync } from 'node:fs';
const colors = JSON.parse(readFileSync(new URL('../packages/ui/src/tokens/design-tokens.json', import.meta.url), 'utf8'));
// Rust serves native HTML fallbacks, so generate their CSS from the MUI palette source.
const aliases = { ink: 'ink', 'ink-soft': 'muted', muted: 'muted', mist: 'background', paper: 'paper', surface: 'paper', line: 'border', rail: 'disabled', brass: 'primary', 'brass-deep': 'primaryDark', accent: 'primary', alarm: 'error', moss: 'success' };
const variables = Object.entries(aliases).map(([name, token]) => `  --${name}: ${colors[token]};`).join('\n');
const start = '/* BEGIN GENERATED IDENTITY THEME */';
const end = '/* END GENERATED IDENTITY THEME */';
const shared = `${start}\n:root {\n${variables}\n}\n.brand-panel, .bar { background-color: ${colors.forest}; }\n.brand-grid { background: ${colors.brandGradient}; }\n.brand-copy span { color: ${colors.mint}; }\n.primary { background: ${colors.primary}; border-color: ${colors.primary}; color: ${colors.paper}; }\n.primary:hover { background: ${colors.primaryDark}; }\n${end}\n`;
for (const name of ['backend/crates/identity-api/src/login.css', 'backend/crates/identity-api/console/console.css']) {
  const path = new URL(`../${name}`, import.meta.url);
  let css = readFileSync(path, 'utf8');
  const i = css.indexOf(start);
  if (i >= 0) css = css.slice(0, i).trimEnd() + '\n';
  writeFileSync(path, css + '\n' + shared);
}

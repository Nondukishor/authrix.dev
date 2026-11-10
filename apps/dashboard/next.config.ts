import path from "node:path";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const landing = new URL(process.env.NEXT_PUBLIC_LANDING_URL || "http://localhost:3001").origin;

const nextConfig: NextConfig = {
  // Self-contained server bundle for the Docker image; traces files from the monorepo root.
  output: "standalone",
  outputFileTracingRoot: path.join(process.cwd(), "../.."),
  poweredByHeader: false,
  skipTrailingSlashRedirect: true,
  reactStrictMode: true,
  transpilePackages: ["@identity/ui", "@identity/i18n"],
  experimental: {
    optimizePackageImports: ["@mui/material", "@mui/icons-material"],
  },
  // Redirects run before proxy.ts. Marketing pages live in the landing app.
  async redirects() {
    return [
      { source: "/", destination: "/workspaces", permanent: false },
      { source: "/plans", destination: `${landing}/pricing`, permanent: false },
    ];
  },
};

export default createNextIntlPlugin()(nextConfig);

import path from "node:path";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const nextConfig: NextConfig = {
  // Self-contained server bundle for the Docker image; traces files from the monorepo root.
  output: "standalone",
  outputFileTracingRoot: path.join(process.cwd(), "../.."),
  poweredByHeader: false,
  reactStrictMode: true,
  transpilePackages: ["@identity/ui", "@identity/i18n"],
  experimental: {
    optimizePackageImports: ["@mui/material", "@mui/icons-material"],
  },
  async redirects() {
    return [{ source: "/plans", destination: "/pricing", permanent: true }];
  },
};

export default createNextIntlPlugin()(nextConfig);

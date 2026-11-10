import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";
import { base } from "./base.js";

/** Rules for Next.js App Router applications. */
export const nextConfig = [...base, ...nextVitals, ...nextTypescript];

export default nextConfig;

"use client";

import { Link as MuiLink, type LinkProps as MuiLinkProps } from "@mui/material";
import NextLink from "next/link";

/** MUI-styled link with Next.js client-side navigation. Safe to render from server components. */
export function AppLink({ href, ...props }: Omit<MuiLinkProps, "href" | "component"> & { href: string }) {
  return <MuiLink component={NextLink} href={href} {...props} />;
}

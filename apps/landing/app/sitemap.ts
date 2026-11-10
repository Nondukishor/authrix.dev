import { siteUrls } from "@identity/ui/utils/urls";
import type { MetadataRoute } from "next";
import { allDocs } from "@/lib/docs";

export default function sitemap(): MetadataRoute.Sitemap {
  const paths = ["/", "/pricing", "/docs", ...allDocs.map((page) => `/docs/${page.slug}`)];
  return paths.map((path) => ({ url: new URL(path, siteUrls.landing).toString() }));
}

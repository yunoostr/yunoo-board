import { DISCORD_URL, GITHUB_REPOSITORY_URL } from "./site";
import { SITE_ORIGIN } from "./siteOrigin";

export const SITE_NAME = "Yunoo";
export const SITE_TAGLINE = "A team of coding bots with names, jobs and skills";

// The canonical set of official properties. Search engines and AI answer engines read `sameAs`
// to tie an entity to its real homes, which is the signal a look-alike domain cannot copy.
export const OFFICIAL_PROFILES = [GITHUB_REPOSITORY_URL, DISCORD_URL] as const;

export type JsonLd = Record<string, unknown>;

export const absoluteUrl = (pathname: string): string => new URL(pathname, SITE_ORIGIN).href;

const ORGANIZATION_ID = absoluteUrl("/#organization");
const WEBSITE_ID = absoluteUrl("/#website");
const SOFTWARE_ID = absoluteUrl("/#software");

export const organizationJsonLd = (): JsonLd => ({
  "@type": "Organization",
  "@id": ORGANIZATION_ID,
  name: SITE_NAME,
  url: absoluteUrl("/"),
  logo: absoluteUrl("/apple-touch-icon.png"),
  sameAs: [GITHUB_REPOSITORY_URL],
});

export const websiteJsonLd = (): JsonLd => ({
  "@type": "WebSite",
  "@id": WEBSITE_ID,
  name: SITE_NAME,
  url: absoluteUrl("/"),
  publisher: { "@id": ORGANIZATION_ID },
});

export const softwareJsonLd = (description: string): JsonLd => ({
  "@type": "SoftwareApplication",
  "@id": SOFTWARE_ID,
  name: SITE_NAME,
  description,
  url: absoluteUrl("/"),
  downloadUrl: absoluteUrl("/download"),
  applicationCategory: "DeveloperApplication",
  operatingSystem: "macOS, Windows, Linux",
  license: "https://opensource.org/license/mit",
  isAccessibleForFree: true,
  offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
  publisher: { "@id": ORGANIZATION_ID },
  sameAs: [...OFFICIAL_PROFILES],
});

export const breadcrumbJsonLd = (items: ReadonlyArray<{ name: string; path: string }>): JsonLd => ({
  "@type": "BreadcrumbList",
  itemListElement: items.map((item, index) => ({
    "@type": "ListItem",
    position: index + 1,
    name: item.name,
    item: absoluteUrl(item.path),
  })),
});

export const jsonLdGraph = (nodes: ReadonlyArray<JsonLd>): string =>
  // `<` is escaped so page text inside the graph can never close the script tag.
  JSON.stringify({ "@context": "https://schema.org", "@graph": nodes }).replace(/</g, "\\u003c");

// Indexable static pages. The 404 (noindex) stays out of the sitemap.
export const STATIC_PAGES = [
  { path: "/", priority: "1.0" },
  { path: "/download", priority: "0.9" },
  { path: "/privacy", priority: "0.5" },
  { path: "/support", priority: "0.5" },
] as const;

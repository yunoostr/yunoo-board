import type { VercelConfig } from "@vercel/config/v1";

const REMOVED_LOCALES = ["de", "es", "ja", "ko", "pl", "pt-br", "ru", "zh"];

export const config: VercelConfig = {
  // `**` also matches branch names with a slash; `main` matches both rules and one `true` wins.
  // Source: https://vercel.com/docs/project-configuration/git-configuration
  git: {
    deploymentEnabled: { main: true, "**": false },
  },
  // Vercel's cached node_modules is linked to the workspace's .pnpm-store.
  installCommand:
    "npm install -g vite-plus && vp exec -w -- env pnpm_config_store_dir=.pnpm-store vp install --filter '@yunoo/marketing...'",
  buildCommand: "vp run --filter @yunoo/marketing build",
  outputDirectory: "dist",
  // One URL per page: `/download/` and `/download` both served 200 before, which splits ranking signals.
  trailingSlash: false,
  // curl | sh requires plain, uncompressed scripts with no cache across deploys.
  headers: [
    {
      source: "/install.sh",
      headers: [
        { key: "Content-Type", value: "text/x-shellscript; charset=utf-8" },
        { key: "Cache-Control", value: "public, max-age=300" },
      ],
    },
    {
      source: "/install.ps1",
      headers: [
        { key: "Content-Type", value: "text/plain; charset=utf-8" },
        { key: "Cache-Control", value: "public, max-age=300" },
      ],
    },
  ],
  redirects: [
    ...REMOVED_LOCALES.flatMap((locale) => [
      { source: `/${locale}`, destination: "/", permanent: true },
      { source: `/${locale}/download`, destination: "/download", permanent: true },
    ]),
    {
      source: "/mobile",
      destination: "/download",
      permanent: false,
    },
  ],
};

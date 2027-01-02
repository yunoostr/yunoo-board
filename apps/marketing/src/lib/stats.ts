import type { Locale } from "../i18n/locales";
import { GITHUB_REPOSITORY } from "./site";

/** Below this, a count says more about our age than about the app. */
const SHOWN_FROM = 50;

async function readStars(): Promise<number | null> {
  const forced = process.env.YUNOO_GITHUB_STARS;
  if (forced) return Number(forced);
  const token = process.env.GITHUB_TOKEN;
  try {
    const response = await fetch(`https://api.github.com/repos/${GITHUB_REPOSITORY}`, {
      headers: token ? { authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    const repository: { stargazers_count?: number } = await response.json();
    return repository.stargazers_count ?? null;
  } catch {
    return null;
  }
}

let stars: Promise<number | null> | undefined;

/** Read once per build, never by the browser of a visitor. Without an answer, the site shows no count. */
export const githubStars = (): Promise<number | null> => (stars ??= readStars());

/** 1299 reads "1.2k": always rounded down. `null` when there is nothing to show. */
export function formatStars(count: number | null, locale: Locale): string | null {
  if (count === null || !Number.isInteger(count) || count < SHOWN_FROM) return null;
  if (count < 1000) return String(count);
  const thousands = count < 100_000 ? Math.floor(count / 100) / 10 : Math.floor(count / 1000);
  return locale === "fr" ? `${String(thousands).replace(".", ",")}\u00a0k` : `${thousands}k`;
}

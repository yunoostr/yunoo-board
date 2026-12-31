import { foldSearchText } from "./path.ts";

/**
 * How well a Linear issue answers what someone types to find it, the best first; null when it
 * does not. By number (`12`, `ENG-12`), then by the words of its title.
 */
export function rankLinearIssue(
  issue: { readonly identifier: string; readonly title: string },
  query: string,
): number | null {
  const wanted = foldSearchText(query.trim());
  if (wanted === "") return 0;
  const identifier = issue.identifier.toLowerCase();
  const number = identifier.slice(identifier.lastIndexOf("-") + 1);
  if (identifier === wanted || number === wanted) return 0;
  if (identifier.startsWith(wanted) || number.startsWith(wanted)) return 1;
  const title = foldSearchText(issue.title);
  const place = title.indexOf(wanted);
  if (place === -1) return null;
  return place === 0 ||
    title.split(/[^\p{L}\p{M}\p{N}_-]+/u).some((word) => word.startsWith(wanted))
    ? 2
    : 3;
}

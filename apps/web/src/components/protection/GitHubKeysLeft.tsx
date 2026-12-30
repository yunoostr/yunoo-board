import { BOTS_GITHUB_KEY_PAGES, type GitHubKeyKind } from "@yunoo/contracts";
import { T } from "gt-react";

const LINK = {
  target: "_blank",
  rel: "noreferrer",
  className: "text-foreground underline underline-offset-2",
} as const;

/** Says that a key the bots had may still work, and where to end it. `kinds` holds one at least. */
export function GitHubKeysLeft(props: { readonly kinds: ReadonlyArray<GitHubKeyKind> }) {
  const { kinds } = props;
  return !kinds.includes("token") ? (
    <T>
      Yunoo can’t confirm that every GitHub key your bots had stopped working. Unless you already
      did, remove “GitHub CLI” from{" "}
      <a href={BOTS_GITHUB_KEY_PAGES.account} {...LINK}>
        your GitHub applications
      </a>
      : it also signs out the ones you use yourself.
    </T>
  ) : !kinds.includes("account") ? (
    <T>
      Yunoo can’t confirm that every GitHub key your bots had stopped working. Unless you already
      did, delete the token you gave them from{" "}
      <a href={BOTS_GITHUB_KEY_PAGES.token} {...LINK}>
        your GitHub tokens
      </a>
      .
    </T>
  ) : (
    <T>
      Yunoo can’t confirm that every GitHub key your bots had stopped working. Unless you already
      did, remove “GitHub CLI” from{" "}
      <a href={BOTS_GITHUB_KEY_PAGES.account} {...LINK}>
        your GitHub applications
      </a>
      , which also signs out the ones you use yourself, and delete any token you gave them from{" "}
      <a href={BOTS_GITHUB_KEY_PAGES.token} {...LINK}>
        your GitHub tokens
      </a>
      .
    </T>
  );
}

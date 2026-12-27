import { WITHHELD } from "@yunoo/contracts";

export { WITHHELD };

const WEBHOOK_URL_TOKEN =
  /(\/(?:v1\/hooks\/[0-9a-f]{16}|api\/hooks)\/[^/\s"'\\]+\/)[A-Za-z0-9_-]+/g;

/**
 * Shows a webhook URL with its last segment withheld, as Settings is where the full URL lives.
 * Matches the URL as the server prints it, not an escaped or split one.
 */
export const withoutWebhookUrlToken = (text: string) =>
  text.replace(WEBHOOK_URL_TOKEN, `$1${WITHHELD}`);

/** A slash or a backslash, as it is or encoded as in an address, up to three times over. */
const SLASH = "(?:[/\\\\]|%(?:25){0,3}(?:2f|5c))";
/** What ends an address in a text, its query included. */
const END = "\\s\"'<>";
/** What names a hook, which its URL shows: no token starts like it. */
const HOOK_ID = `(?:auto-|wf-|scheduled-task(?::|%(?:25){0,3}3a))(?:(?!${SLASH})[^${END}?#])*`;
// Without its first part too: an address called with two slashes takes it for the host.
const HOOK_PATH = new RegExp(
  `((?:api${SLASH}+hooks${SLASH}+(?:${HOOK_ID}${SLASH}+)?)|(?:hooks${SLASH}+${HOOK_ID}${SLASH}+))[^${END}]+`,
  "gi",
);

/**
 * `text` with all that follows the id of a hook withheld in each address it holds, for logs and
 * traces. No secret has to be known for it: an address replaced since is one no more.
 */
export const withoutHookAddresses = (text: string) => {
  try {
    return text.replace(HOOK_PATH, `$1${WITHHELD}`);
  } catch {
    // Too long for the expression. Its writer must go on, and what it holds is not known.
    return WITHHELD;
  }
};

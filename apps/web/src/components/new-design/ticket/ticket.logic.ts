const PULL_REQUEST_PATH = /^\/(.+?)\/(?:-\/)?(?:pull|pulls|merge_requests|pull-requests)\/(\d+)/;

/** A pull request's address in few words: its repository and its number, or else the address. */
export function pullRequestAddressName(url: string): {
  readonly repository: string;
  readonly number: string | null;
} {
  const { host, pathname } = new URL(url);
  const match = PULL_REQUEST_PATH.exec(pathname);
  return match?.[1] !== undefined && match[2] !== undefined
    ? { repository: match[1], number: match[2] }
    : { repository: host + pathname, number: null };
}

/** The name a sentence starts with, apart from the rest, so the page can stress it. */
export const splitActor = (sentence: string, actor: string): readonly [string, string] =>
  sentence.startsWith(actor) ? [actor, sentence.slice(actor.length)] : ["", sentence];

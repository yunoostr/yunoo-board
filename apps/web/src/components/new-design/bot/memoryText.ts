/** A note's text without its first heading, when that is the title already shown above it. */
export function withoutTitle(text: string, title: string) {
  const heading = /^\s*#{1,2}\s+(.+?)\s*#*\s*(?:\n|$)/.exec(text);
  return heading?.[1]?.toLocaleLowerCase() === title.trim().toLocaleLowerCase()
    ? text.slice(heading[0].length)
    : text;
}

/** The index as it reads: its links name files, which open from the list beside it. */
export const withoutNoteLinks = (index: string) =>
  index.replace(/\[([^\]]+)\]\((?:\.?\/)?memory\/[^)\s]+\)/g, "$1");

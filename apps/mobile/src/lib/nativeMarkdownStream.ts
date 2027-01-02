import { createMarkdownBlockFold } from "@yunoo/shared/markdownStreamBlocks";
import {
  type FileLinkChecks,
  fileLinkChecks,
  markdownForNativeParsing,
  markdownForNativeRendering,
  markdownHasHtml,
  markdownWithFileEmbeds,
  markdownWithoutFileLinks,
  markdownWithInlineFileLinks,
  markdownWithTableBreaks,
  markdownWithTextDirection,
  mayHoldRightToLeft,
} from "./markdownDocument";

export interface NativeMarkdownOptions {
  /** The inline code to link as a file; `undefined` where no file opens, so that none is linked. */
  readonly fileLink: RegExp | undefined;
  readonly fileEmbedLabel?: ((href: string, standalone: boolean) => string | null) | undefined;
}

export interface NativeMarkdown {
  readonly markdown: string;
  readonly fileHrefs: ReadonlySet<string>;
}

const NO_FILE_HREFS: ReadonlySet<string> = new Set();
const NO_FILE_LINKS: FileLinkChecks = { inlineCode: false, prose: false };

/**
 * The Markdown the native renderer draws, before link badges and text direction, from one pass
 * over all of `text`. A block of a longer document passes that document's file link checks.
 */
export function wholeNativeMarkdown(
  text: string,
  { fileLink, fileEmbedLabel }: NativeMarkdownOptions,
  documentChecks?: FileLinkChecks,
): NativeMarkdown {
  const markdown = fileLink === undefined ? markdownWithoutFileLinks(text) : text;
  if (!fileEmbedLabel) {
    return {
      markdown: markdownForNativeRendering(markdown, fileLink, documentChecks),
      fileHrefs: NO_FILE_HREFS,
    };
  }
  const content = markdownWithInlineFileLinks(
    markdownForNativeParsing(markdown),
    fileLink,
    documentChecks,
  );
  const files = markdownWithFileEmbeds(content, fileEmbedLabel);
  return { markdown: markdownWithTableBreaks(files.markdown), fileHrefs: files.fileHrefs };
}

function joined(parts: ReadonlyArray<NativeMarkdown>): NativeMarkdown {
  const linked = parts.filter((part) => part.fileHrefs.size > 0);
  return {
    markdown: parts.map((part) => part.markdown).join(""),
    fileHrefs:
      linked.length > 1
        ? new Set(linked.flatMap((part) => [...part.fileHrefs]))
        : (linked[0]?.fileHrefs ?? NO_FILE_HREFS),
  };
}

const checksKey = (checks: FileLinkChecks) => (checks.inlineCode ? 1 : 0) + (checks.prose ? 2 : 0);

/** One result for each set of checks asked for; the document's only change with its file paths. */
function byChecks(prepare: (documentChecks: FileLinkChecks) => NativeMarkdown) {
  const prepared: Array<NativeMarkdown | undefined> = [];
  return (documentChecks: FileLinkChecks) =>
    (prepared[checksKey(documentChecks)] ??= prepare(documentChecks));
}

function streamedNativeMarkdown(options: NativeMarkdownOptions) {
  const checksOf = (source: string) =>
    options.fileLink === undefined
      ? NO_FILE_LINKS
      : fileLinkChecks(markdownForNativeParsing(source), options.fileLink);
  const fold = createMarkdownBlockFold(
    // Raw HTML can turn into Markdown that reaches other blocks, like a `<p>` before a definition.
    (source) => {
      if (markdownHasHtml(source)) return null;
      const checks = checksOf(source);
      const prepared = byChecks((documentChecks) =>
        wholeNativeMarkdown(source, options, documentChecks),
      );
      return {
        checks,
        // The document's checks only matter to a block where they find what its own did not.
        prepared: (document: FileLinkChecks) =>
          prepared({
            inlineCode: document.inlineCode && !checks.inlineCode,
            prose: document.prose && !checks.prose,
          }),
      };
    },
    (blocks) => ({
      checks: {
        inlineCode: blocks.some((block) => block.checks.inlineCode),
        prose: blocks.some((block) => block.checks.prose),
      },
      prepared: byChecks((documentChecks) =>
        joined(blocks.map((block) => block.prepared(documentChecks))),
      ),
    }),
    { headingIds: false },
  );
  return (markdown: string): NativeMarkdown => {
    const blocks = fold(markdown);
    if (blocks === null || markdownHasHtml(blocks.tail)) {
      return wholeNativeMarkdown(markdown, options);
    }
    const { finished, tail } = blocks;
    const found = finished.checks.inlineCode && finished.checks.prose;
    const tailChecks = found ? finished.checks : checksOf(tail);
    const documentChecks = {
      inlineCode: finished.checks.inlineCode || tailChecks.inlineCode,
      prose: finished.checks.prose || tailChecks.prose,
    };
    return joined([
      finished.prepared(documentChecks),
      wholeNativeMarkdown(tail, options, documentChecks),
    ]);
  };
}

// Threads open side by side each have their own embed labels.
const MAX_OPTION_SETS = 8;
const preparers: Array<{
  readonly options: NativeMarkdownOptions;
  readonly prepare: (markdown: string) => NativeMarkdown;
}> = [];

/**
 * `wholeNativeMarkdown`, with the blocks a reply has finished prepared once: while it streams,
 * each update prepares only the block still being written.
 */
export function nativeMarkdown(markdown: string, options: NativeMarkdownOptions): NativeMarkdown {
  let preparer = preparers.find(
    (known) =>
      known.options.fileLink === options.fileLink &&
      known.options.fileEmbedLabel === options.fileEmbedLabel,
  );
  if (preparer === undefined) {
    if (preparers.length >= MAX_OPTION_SETS) preparers.shift();
    preparer = { options, prepare: streamedNativeMarkdown(options) };
    preparers.push(preparer);
  }
  return preparer.prepare(markdown);
}

const foldTextDirection = createMarkdownBlockFold(
  (source) => ({ markdown: markdownWithTextDirection(source) }),
  (blocks) => ({ markdown: blocks.map((block) => block.markdown).join("") }),
  { headingIds: false },
);

/**
 * `markdownWithTextDirection`, block by block in the same way. It comes after the link badges,
 * which write some links anew.
 */
export function nativeTextDirection(markdown: string): string {
  if (!mayHoldRightToLeft(markdown)) return markdown;
  const blocks = foldTextDirection(markdown);
  return blocks === null
    ? markdownWithTextDirection(markdown)
    : blocks.finished.markdown + markdownWithTextDirection(blocks.tail);
}

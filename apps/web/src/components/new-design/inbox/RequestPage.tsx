import type { EnvironmentId } from "@yunoo/contracts";
import { markdownExcerpt } from "@yunoo/shared/markdownExcerpt";
import type { ReactNode } from "react";

import ChatMarkdown from "../../ChatMarkdown";
import { EnvironmentContextChip } from "../../EnvironmentContextChip";

/** The column a request is read in. It scrolls; its panel does not. */
export function RequestPage({ children }: { readonly children: ReactNode }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
      <div className="mx-auto w-full max-w-160 px-6 pt-8 pb-12 text-nd-body text-nd-text max-md:pt-4">
        {children}
      </div>
    </div>
  );
}

/** Who asks, and the thread or the automation it comes from. */
export function RequestFrom({
  picture,
  name,
  environmentId,
  children,
}: {
  readonly picture: ReactNode;
  readonly name: ReactNode;
  /** Set when requests come from several machines: it says which. */
  readonly environmentId: EnvironmentId | null;
  /** The way to where it comes from. */
  readonly children?: ReactNode;
}) {
  return (
    <div className="mb-6 flex items-center gap-3">
      <span className="flex shrink-0 -space-x-2">{picture}</span>
      <div className="flex min-w-0 flex-col items-start">
        <span className="max-w-full truncate font-semibold">{name}</span>
        <span className="flex max-w-full min-w-0 items-center gap-2 text-nd-text-muted">
          {children}
          {environmentId === null ? null : (
            <EnvironmentContextChip record={{ environmentId, label: environmentId }} />
          )}
        </span>
      </div>
    </div>
  );
}

/** The link of `RequestFrom`: quiet, and cut before it wraps. */
export const REQUEST_FROM_LINK_CLASS =
  "flex min-w-0 cursor-pointer items-center gap-1 rounded-nd-control outline-none hover:text-nd-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&_svg]:size-3 [&_svg]:shrink-0";

export function RequestTitle({ children }: { readonly children: ReactNode }) {
  return <h2 className="text-xl leading-7 font-semibold text-balance wrap-anywhere">{children}</h2>;
}

/** What comes with a request, in the words of who asks. */
export function RequestContext({
  text,
  environmentId,
}: {
  readonly text: string;
  readonly environmentId: EnvironmentId;
}) {
  return text.trim() === "" ? null : (
    <ChatMarkdown
      text={text}
      cwd={undefined}
      environmentId={environmentId}
      parseRawHtml={false}
      className="mt-1 text-nd-body text-nd-text-muted"
    />
  );
}

/** A heading as plain text: the marks of its Markdown are not read out. */
export const plainTitle = (text: string) => markdownExcerpt(text) || text;

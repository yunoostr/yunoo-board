import { ArrowUpRightIcon, CheckIcon, CopyIcon, LinkIcon } from "~/icons";
import { msg, useGT } from "gt-react";
import { createContext, use, type ComponentProps, type ReactNode } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { Button } from "./ui/button";
import { usePreviewCardActions } from "./ui/preview-card";
import { Skeleton } from "./ui/skeleton";

/** The room of a link's card, the same for every kind of link. */
export function LinkCardFrame({ children }: { children: ReactNode }) {
  return <div className="w-85 max-w-[calc(100vw-2rem)] min-w-0 p-3">{children}</div>;
}

const ADDRESS_COPY_TARGET = {
  target: "link",
  unavailableMessage: msg("Clipboard API is unavailable while copying link."),
  failureMessage: msg("Failed to copy link to the clipboard."),
};

/** Writes the badge's address back as text. Null where the text is only read. */
export const BadgeToAddressContext = createContext<(() => void) | null>(null);

/** The end of every link's card: where it really leads, and what to do with it. */
export function LinkCardAddress({
  address,
  isPath = false,
  canOpen = true,
}: {
  address: string;
  isPath?: boolean;
  canOpen?: boolean;
}) {
  const gt = useGT();
  const { dismiss, openTrigger } = usePreviewCardActions();
  const badgeToAddress = use(BadgeToAddressContext);
  const { copyToClipboard, isCopied } = useCopyToClipboard({ target: ADDRESS_COPY_TARGET });
  return (
    <>
      <p
        dir="ltr"
        className="mt-2 line-clamp-4 font-mono text-2xs leading-relaxed text-muted-foreground wrap-anywhere"
      >
        {address}
      </p>
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {canOpen ? (
          <Button size="xs" variant="outline" onClick={openTrigger}>
            <ArrowUpRightIcon />
            {gt({ context: "verb, opens a link" })`Open`}
          </Button>
        ) : null}
        <Button size="xs" variant="outline" onClick={() => copyToClipboard(address)}>
          {isCopied ? <CheckIcon /> : <CopyIcon />}
          {isCopied ? gt`Copied` : isPath ? gt`Copy path` : gt`Copy address`}
        </Button>
        {badgeToAddress === null ? null : (
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              dismiss();
              badgeToAddress();
            }}
          >
            <LinkIcon />
            {gt({ context: "verb, turns a link's badge back into its address" })`Show address`}
          </Button>
        )}
      </div>
    </>
  );
}

/** A link's card: what kind of thing it leads to, its name, what Yunoo knows of it. */
export function LinkCard({
  icon,
  kind,
  title,
  details,
  detailsIcon,
  note,
  ...address
}: {
  icon: ReactNode;
  kind: ReactNode;
  title?: string | null;
  details?: ReactNode;
  detailsIcon?: ReactNode;
  /** Said when the name may not be the page's own. */
  note?: string | null;
} & ComponentProps<typeof LinkCardAddress>) {
  return (
    <LinkCardFrame>
      <div className="flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground">
        <span aria-hidden className="inline-flex shrink-0 [&_:is(svg,img)]:size-3">
          {icon}
        </span>
        <span className="min-w-0 truncate">{kind}</span>
      </div>
      {title ? (
        <p className="mt-1 text-sm font-medium leading-snug text-foreground text-pretty wrap-anywhere">
          {title}
        </p>
      ) : null}
      {details ? (
        <p className="mt-1 flex items-start gap-1.5 text-xs text-muted-foreground [&_svg]:mt-px [&_svg]:size-3.5 [&_svg]:shrink-0">
          {detailsIcon}
          <span className="min-w-0 wrap-anywhere">{details}</span>
        </p>
      ) : null}
      {note ? <p className="mt-1 text-xs text-muted-foreground">{note}</p> : null}
      <LinkCardAddress {...address} />
    </LinkCardFrame>
  );
}

/** A card while its page is read, or once that failed: what the address already says. */
export function LinkCardPending({
  name,
  number,
  failure,
}: {
  name: string;
  number: string;
  failure: string | null;
}) {
  return (
    <div className="min-w-0" aria-busy={failure === null || undefined}>
      <div className="flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground">
        <span className="min-w-0 truncate">{name}</span>
        <span className="shrink-0">{number}</span>
      </div>
      {failure === null ? (
        // The room of a title and of the line under it, so the card opens near its final size.
        <div aria-hidden className="mt-1 space-y-2">
          <Skeleton className="h-4.5 w-3/4" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      ) : (
        <p className="mt-1 text-xs text-muted-foreground">{failure}</p>
      )}
    </div>
  );
}

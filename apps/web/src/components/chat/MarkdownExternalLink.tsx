import { faviconUrlForOrigin } from "@yunoo/shared/favicon";
import { GlobeIcon } from "~/icons";
import { Children, memo, useState, type ReactNode } from "react";

import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";

import { cn } from "../../lib/utils";
import { sourceControlIcon } from "../../sourceControlPresentation";

// Inline-level and selectable: triple-click selection stops at block-level and select-none boxes.
const MARKDOWN_LINK_FAVICON_CLASS_NAME = "inline-block size-[14px] [vertical-align:-0.125em]";

const failedFaviconHosts = new Set<string>();

function sourceControlHostIcon(host: string, className: string | undefined): ReactNode {
  const definition = sourceControlClients.findByPublicDomain(host);
  if (definition === undefined) return null;
  const Icon = sourceControlIcon(definition);
  return <Icon {...(className ? { className } : {})} />;
}

/** A site's icon: its source control mark, its favicon, or a globe. */
export const SiteIcon = memo(function SiteIcon({
  host,
  className,
}: {
  host: string;
  className?: string | undefined;
}) {
  const [failedHost, setFailedHost] = useState<string | null>(null);
  const brandIcon = sourceControlHostIcon(host, className);
  if (brandIcon !== null) return brandIcon;
  const faviconUrl = faviconUrlForOrigin(`https://${host}`);
  if (faviconUrl === null || failedHost === host || failedFaviconHosts.has(host)) {
    return <GlobeIcon className={className} />;
  }
  return (
    <img
      src={faviconUrl}
      alt=""
      loading="lazy"
      draggable={false}
      className={cn(className, "rounded-sm")}
      onError={() => {
        failedFaviconHosts.add(host);
        setFailedHost(host);
      }}
    />
  );
});

function MarkdownLinkFavicon({ host }: { host: string }) {
  return (
    <span className="ms-[0.25em] me-[0.2em]" aria-hidden>
      <SiteIcon host={host} className={MARKDOWN_LINK_FAVICON_CLASS_NAME} />
    </span>
  );
}

function leadingExternalLinkTextLength(text: string): number {
  const protocol = /^(?:https?:\/\/)/i.exec(text)?.[0];
  if (protocol) return protocol.length;
  // A whole code point, so a surrogate pair is not split across elements.
  return Array.from(text.slice(0, 2))[0]?.length ?? 0;
}

// Keep short labels such as PR numbers intact in narrow table columns.
function breakableExternalLinkText(text: string): ReactNode[] {
  return Array.from(text.matchAll(/\s+|\S+/g), ({ 0: word, index: start }) =>
    word.length <= 16 ? (
      word
    ) : (
      <span key={start} className="[overflow-wrap:anywhere]">
        {word}
      </span>
    ),
  );
}

export function MarkdownExternalLinkContent({
  host,
  plainText,
  children,
}: {
  host: string;
  plainText: string | null;
  children: ReactNode;
}) {
  if (plainText) {
    const leadingLength = leadingExternalLinkTextLength(plainText);
    return (
      <>
        <span className="whitespace-nowrap">
          <MarkdownLinkFavicon host={host} />
          {plainText.slice(0, leadingLength)}
        </span>
        {breakableExternalLinkText(plainText.slice(leadingLength))}
      </>
    );
  }

  const childNodes = Children.toArray(children);
  const firstChild = childNodes[0];

  if (typeof firstChild === "string" && firstChild.length > 0) {
    const leadingLength = leadingExternalLinkTextLength(firstChild);
    return (
      <>
        <span className="whitespace-nowrap">
          <MarkdownLinkFavicon host={host} />
          {firstChild.slice(0, leadingLength)}
        </span>
        {breakableExternalLinkText(firstChild.slice(leadingLength))}
        {childNodes.slice(1)}
      </>
    );
  }

  return (
    <>
      <span className="[overflow-wrap:anywhere]">
        <MarkdownLinkFavicon host={host} />
        {firstChild}
      </span>
      {childNodes.slice(1)}
    </>
  );
}

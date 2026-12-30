import { useEffect, useRef, type ReactNode } from "react";
import { useGT } from "gt-react";
import { ArrowLeftIcon, XIcon } from "lucide-react";

import { ListTool } from "../lists/ListTools";
import { RowTab, TabRow } from "../TabRow";

/** The one row above a review: its tabs, then what the person can do with the pull request. */
export function ReviewHeader<Tab extends string>({
  tabs,
  value,
  onValueChange,
  onTabIntent,
  onBack,
  onClose,
  closeLabel,
  children,
}: {
  readonly tabs: ReadonlyArray<{ readonly value: Tab; readonly label: string }>;
  readonly value: Tab;
  readonly onValueChange: (tab: Tab) => void;
  /** The pointer rests on a tab, or focus reaches it: its content can load. */
  readonly onTabIntent: (tab: Tab) => void;
  readonly onBack: (() => void) | undefined;
  readonly onClose: (() => void) | undefined;
  readonly closeLabel: string;
  /** The checks, the opinion, the merge and the menu. */
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const rest = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a rest timer still pending when the row unmounts must not load for a closed panel
  useEffect(() => () => clearTimeout(rest.current), []);
  return (
    <div className="flex h-10 shrink-0 items-center gap-1 border-b border-nd-line ps-2 pe-1.5">
      {onBack ? (
        <ListTool label={gt`Back to pull requests`} onClick={onBack}>
          <ArrowLeftIcon aria-hidden />
        </ListTool>
      ) : null}
      <TabRow
        className="shrink-0"
        label={gt`Pull request tabs`}
        value={value}
        onValueChange={onValueChange}
      >
        {tabs.map((tab) => (
          <RowTab
            key={tab.value}
            value={tab.value}
            onPointerEnter={() => {
              clearTimeout(rest.current);
              rest.current = setTimeout(() => onTabIntent(tab.value), 150);
            }}
            onPointerLeave={() => clearTimeout(rest.current)}
            onFocus={() => onTabIntent(tab.value)}
          >
            {tab.label}
          </RowTab>
        ))}
      </TabRow>
      <div className="ms-auto flex min-w-0 items-center gap-1.5">{children}</div>
      {onClose ? (
        <ListTool label={closeLabel} onClick={onClose}>
          <XIcon aria-hidden />
        </ListTool>
      ) : null}
    </div>
  );
}

/** A row under the header, for what belongs to one tab only. */
export function ReviewTabTools({ children }: { readonly children: ReactNode }) {
  return (
    <div className="flex h-9 shrink-0 items-center border-b border-nd-line px-4 text-xs">
      {children}
    </div>
  );
}

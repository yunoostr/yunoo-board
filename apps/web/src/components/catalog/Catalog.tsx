import { ArrowRightIcon, SearchIcon } from "lucide-react";
import { T } from "gt-react";
import { type ReactNode, useEffect, useRef } from "react";

import { isElectron } from "~/env";
import { isEditableFocused } from "~/lib/editableFocus";
import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarInset } from "../ui/sidebar";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { WorkspaceBreadcrumb } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";

/** A full page of the catalog kind: breadcrumb on top, then a wide scrolling column. */
export function CatalogPage(props: {
  readonly area: string;
  readonly breadcrumbLabel: string;
  readonly breadcrumb: ReactNode;
  /** At the end of the top bar, such as the computer the page reads. */
  readonly headerEnd?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <SidebarInset
      {...workspaceAreaProps(props.area, 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="relative bg-background">
          <WorkspaceBreadcrumb ariaLabel={props.breadcrumbLabel}>
            {props.breadcrumb}
          </WorkspaceBreadcrumb>
          {props.headerEnd === undefined ? null : (
            <>
              <span className="min-w-0 flex-1" />
              {props.headerEnd}
            </>
          )}
        </WorkspacePageHeader>
        <div className="topbar-scroll-fade scrollbar-gutter-both min-h-0 min-w-0 flex-1 overflow-y-auto">
          <div className="@container mx-auto flex max-w-[1180px] flex-col gap-10 px-6 pt-8 pb-20 sm:px-10 min-[1700px]:max-w-[1360px]">
            {props.children}
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}

export interface CatalogTab<Value extends string> {
  readonly value: Value;
  readonly label: string;
}

/**
 * Title, one sentence, then a search field that "/" focuses, the tabs when there are two or more,
 * and the page's own controls (a filter, an "Add" menu) at the end.
 */
export function CatalogHeader<Value extends string>(props: {
  readonly title: ReactNode;
  readonly description: ReactNode;
  readonly search: string;
  readonly onSearchChange: (search: string) => void;
  readonly searchPlaceholder: string;
  readonly tabs?: {
    readonly label: string;
    readonly value: Value;
    readonly options: ReadonlyArray<CatalogTab<Value>>;
    readonly onChange: (value: Value) => void;
  };
  readonly controls?: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- listens on the page's window for "/" while the catalog is mounted
  useEffect(() => {
    const view = input.current?.ownerDocument.defaultView;
    if (!view) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.defaultPrevented) return;
      // On keyboards where "/" needs AltGr, Windows reports Ctrl and Alt with it.
      const altGraph = event.getModifierState("AltGraph") || (event.ctrlKey && event.altKey);
      if ((event.ctrlKey || event.altKey) && !altGraph) return;
      // Typing, or a popup with the focus such as the filter, keeps its "/".
      if (isEditableFocused(event.target)) return;
      if (
        event.target instanceof Element &&
        event.target.closest('[role="dialog"], [role="menu"]') !== null
      )
        return;
      event.preventDefault();
      input.current?.focus();
    };
    view.addEventListener("keydown", onKeyDown);
    return () => view.removeEventListener("keydown", onKeyDown);
  }, []);
  const tabs = props.tabs;
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-3xl leading-none font-semibold tracking-tight">{props.title}</h1>
        <p className="mt-2.5 text-base text-muted-foreground">{props.description}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <InputGroup variant="filled" size="xl" className="min-w-40 flex-1">
          <InputGroupAddon>
            <SearchIcon aria-hidden />
          </InputGroupAddon>
          <InputGroupInput
            ref={input}
            type="search"
            aria-label={props.searchPlaceholder}
            aria-keyshortcuts="/"
            placeholder={props.searchPlaceholder}
            value={props.search}
            onChange={(event) => props.onSearchChange(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && props.search !== "") {
                event.preventDefault();
                props.onSearchChange("");
              }
            }}
          />
        </InputGroup>
        {tabs !== undefined && tabs.options.length > 1 ? (
          <ToggleGroup
            aria-label={tabs.label}
            value={[tabs.value]}
            onValueChange={(values) => {
              const next = tabs.options.find((option) => option.value === values[0]);
              if (next) tabs.onChange(next.value);
            }}
          >
            {tabs.options.map((option) => (
              <Toggle key={option.value} value={option.value}>
                {option.label}
              </Toggle>
            ))}
          </ToggleGroup>
        ) : null}
        {props.controls === undefined ? null : (
          <div className="flex flex-wrap items-center gap-2">{props.controls}</div>
        )}
      </div>
    </div>
  );
}

/** A titled block of rows; "See all" shows when the block holds only part of its list. */
export function CatalogSection(props: {
  readonly title: ReactNode;
  readonly count?: ReactNode;
  readonly onShowAll?: () => void;
  readonly children: ReactNode;
}) {
  return (
    <section className="flex flex-col">
      <div className="mb-1 flex items-baseline gap-2 px-2">
        <h2 className="text-base font-semibold">{props.title}</h2>
        {props.count === undefined ? null : (
          <span className="text-sm text-muted-foreground tabular-nums">{props.count}</span>
        )}
        <span className="flex-1" />
        {props.onShowAll ? (
          <button
            type="button"
            onClick={props.onShowAll}
            className="inline-flex items-center gap-1 rounded-md text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            <T>See all</T>
            <ArrowRightIcon aria-hidden className="size-3.5" />
          </button>
        ) : null}
      </div>
      {props.children}
    </section>
  );
}

/** Rows in two columns once the page is wide enough, the first half on the left. */
export function CatalogColumns(props: { readonly children: ReadonlyArray<ReactNode> }) {
  const half = Math.ceil(props.children.length / 2);
  return (
    <div className="grid grid-cols-1 gap-x-8 @3xl:grid-cols-2">
      <ul className="@3xl:[&>li:last-child>div]:border-b-0">{props.children.slice(0, half)}</ul>
      <ul className="[&>li:last-child>div]:border-b-0">{props.children.slice(half)}</ul>
    </div>
  );
}

/**
 * One frameless row: an icon, a name with an optional note, one line of description, and what sits
 * on the right edge. The rule under it starts below the text and stops at the column's last row.
 * With `onOpen` the whole row opens; a control on the right edge stays its own target.
 */
export function CatalogRow(props: {
  readonly icon: ReactNode;
  readonly name: string;
  /** The whole name when `name` leaves out what the list already says: on hover, and read aloud. */
  readonly fullName?: string | undefined;
  /** A name from code, written as code. */
  readonly isCode?: boolean;
  readonly note?: ReactNode;
  readonly description: ReactNode;
  /** The description goes on as many lines as it needs, instead of being cut. */
  readonly wraps?: boolean;
  /** What trails goes under the text in a narrow window, where the two would share a line. */
  readonly stacks?: boolean;
  readonly trailing?: ReactNode;
  readonly onOpen?: () => void;
}) {
  const nameClass = cn(
    "truncate font-medium",
    props.isCode === true ? "font-mono text-sm" : "text-base",
  );
  return (
    <li className="relative flex list-none items-center gap-4 rounded-xl px-2 has-[>button:hover]:bg-accent/30 has-[[data-row-name]:hover]:bg-accent/30">
      {props.onOpen ? (
        <button
          type="button"
          aria-label={props.fullName ?? props.name}
          onClick={props.onOpen}
          className="absolute inset-0 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        />
      ) : null}
      <span className="pointer-events-none shrink-0">{props.icon}</span>
      <div
        className={cn(
          "flex min-w-0 flex-1 border-b py-3.5",
          props.stacks === true
            ? "flex-col items-start gap-2.5 sm:flex-row sm:items-center sm:gap-4"
            : "items-center gap-4",
        )}
      >
        <div className="pointer-events-none max-w-full min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            {props.fullName === undefined || props.fullName === props.name ? (
              <span className={nameClass}>{props.name}</span>
            ) : (
              <SharedTooltipTrigger
                // Over the row's button to have a hover of its own: a click still opens the row.
                render={
                  <span
                    data-row-name
                    onClick={props.onOpen}
                    className={cn(nameClass, "pointer-events-auto relative")}
                  />
                }
                label={props.fullName}
                align="start"
              >
                {props.name}
              </SharedTooltipTrigger>
            )}
            {props.note ? (
              <span
                className={cn(
                  "text-xs text-muted-foreground",
                  props.isCode === true ? "min-w-0 shrink-[99] truncate" : "shrink-0",
                )}
              >
                {props.note}
              </span>
            ) : null}
          </div>
          <div className={cn("text-sm text-muted-foreground", !props.wraps && "truncate")}>
            {props.description}
          </div>
        </div>
        <span className="relative">{props.trailing}</span>
      </div>
    </li>
  );
}

export interface CatalogCategory<Id extends string> {
  readonly id: Id;
  readonly label: string;
  readonly icon: ReactNode;
}

/** The categories as a grid of icon links, four across on a wide page. */
export function CatalogCategories<Id extends string>(props: {
  readonly title: ReactNode;
  readonly categories: ReadonlyArray<CatalogCategory<Id>>;
  readonly onOpen: (id: Id) => void;
}) {
  return (
    <CatalogSection title={props.title}>
      <ul className="grid grid-cols-2 gap-x-6 gap-y-1 px-2 pt-2 @3xl:grid-cols-4">
        {props.categories.map((category) => (
          <li key={category.id} className="list-none">
            <button
              type="button"
              onClick={() => props.onOpen(category.id)}
              className="flex w-full items-center gap-3 rounded-lg py-2 text-start text-base outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&_svg]:size-4.5 [&_svg]:shrink-0 [&_svg]:text-muted-foreground"
            >
              {category.icon}
              <span className="truncate">{category.label}</span>
            </button>
          </li>
        ))}
      </ul>
    </CatalogSection>
  );
}

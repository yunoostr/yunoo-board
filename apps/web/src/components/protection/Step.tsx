import type { BotsConnection } from "@yunoo/client-runtime/state/botProtection";
import { part, plural, T, useGT, useLocale, Var } from "gt-react";
import { CheckIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { cn } from "~/lib/utils";
import { BundledLogo } from "../atelier/apps/AppLogo";
import { ClaudeAI, OpenAI } from "../Icons";
import { Button } from "../ui/button";
import { DialogDescription, DialogTitle } from "../ui/dialog";
import { ScrollArea } from "../ui/scroll-area";
import { Spinner } from "../ui/spinner";

export function ConnectionIcon(props: {
  readonly id: BotsConnection["id"];
  readonly className?: string;
}) {
  const { className, id } = props;
  if (id === "gitHub") return <BundledLogo slug="github" className={cn("size-4", className)} />;
  const Icon = id === "claude" ? ClaudeAI : OpenAI;
  return <Icon aria-hidden className={cn("size-4", className)} />;
}

/** The button that led to a screen is gone, and focus with it. */
export const focusTitle = (title: HTMLElement | null) => title?.focus({ preventScroll: true });

/** One screen of the window. Mount it with a key: a new one is read out from its title. */
export function Step(props: {
  readonly icon: ReactNode;
  readonly isDone?: boolean;
  readonly title: ReactNode;
  readonly text: ReactNode;
  readonly children?: ReactNode;
  readonly actions?: ReactNode;
  /** False for the screen the window opens on, whose focus is the dialog's to set. */
  readonly takesFocus: boolean;
}) {
  return (
    <>
      <ScrollArea scrollFade className="min-h-0 flex-1">
        <div className="flex flex-col px-6 pt-9 pb-2 sm:px-9">
          <span
            aria-hidden
            className={cn(
              "mx-auto flex size-14 items-center justify-center border [&_svg]:size-6",
              props.isDone === true
                ? "rounded-full border-success/40 bg-success/10 text-success-foreground"
                : "rounded-2xl bg-card",
            )}
          >
            {props.icon}
          </span>
          <DialogTitle
            ref={props.takesFocus ? focusTitle : undefined}
            tabIndex={-1}
            className="mt-5 text-center"
          >
            {props.title}
          </DialogTitle>
          <DialogDescription
            render={<div />}
            className="mx-auto mt-2 max-w-[60ch] text-center text-sm leading-relaxed text-balance"
          >
            {props.text}
          </DialogDescription>
          {props.children === undefined ? null : <div className="mt-6">{props.children}</div>}
        </div>
      </ScrollArea>
      {/* Two buttons high, whatever the screen has, so that nothing above it moves. */}
      <div className="flex min-h-30 flex-col gap-1.5 px-6 pt-4 pb-6 sm:min-h-28 sm:px-9">
        {props.actions}
      </div>
    </>
  );
}

/** What a button that signs in says, the same on the page and in the window it opens. */
export const ConnectName = (props: { readonly name: string; readonly isExpired: boolean }) =>
  props.isExpired ? (
    <T>
      Reconnect <Var>{props.name}</Var>
    </T>
  ) : (
    <T>
      Connect <Var>{props.name}</Var>
    </T>
  );

/** A session opened before protection is replaced at its next turn, not what it had started. */
export const atWork = (
  <T>
    A bot already at work moves to its hidden account at its next turn. What it started before keeps
    your account until it ends or you stop it.
  </T>
);

export function Rows(props: { readonly children: ReactNode }) {
  return <ul className="divide-y border-y text-sm">{props.children}</ul>;
}

export function Row(props: {
  readonly icon: ReactNode;
  readonly children: ReactNode;
  readonly state?: ReactNode;
}) {
  return (
    <li className="flex items-start gap-3 py-2 sm:py-3">
      <span
        aria-hidden
        className="flex h-5 w-5 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-4"
      >
        {props.icon}
      </span>
      <div className="min-w-0 flex-1 leading-5 [overflow-wrap:anywhere]">{props.children}</div>
      {props.state}
    </li>
  );
}

/** The first of `names`, then how many more. */
export function useBotNames() {
  const list = useNames();
  return (names: ReadonlyArray<string>) => {
    const shown = names.length > 3 ? names.slice(0, 2) : names;
    return list(shown, names.length - shown.length);
  };
}

/** "Hugo, Juno and 8 other bots", in the language on screen. */
export function useNames() {
  const gt = useGT();
  const list = useList();
  return (names: ReadonlyArray<string>, more = 0) =>
    more === 0
      ? list(names)
      : list([
          ...names,
          gt`${plural({ count: more }, { one: part`${{ count: more }} other bot`, other: part`${{ count: more }} other bots` })}`,
        ]);
}

export function useList() {
  const locale = useLocale();
  return (names: ReadonlyArray<string>) =>
    new Intl.ListFormat(locale, { type: "conjunction" }).format(names);
}

/** The bots' connections and where each is at. */
export function ConnectionRows(props: {
  readonly connections: ReadonlyArray<BotsConnection>;
  /** The one this screen is about. */
  readonly current?: BotsConnection["id"];
  readonly later?: ReadonlyArray<BotsConnection["id"]>;
}) {
  const { connections, current, later } = props;
  const botNames = useBotNames();
  return (
    <Rows>
      {connections.map((connection) => (
        <li
          key={connection.id}
          aria-current={connection.id === current ? "step" : undefined}
          className="flex min-h-15 items-center gap-3 py-2.5"
        >
          <span className="flex w-5 shrink-0 justify-center">
            <ConnectionIcon id={connection.id} />
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="font-medium">{connection.name}</span>
            <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
              {connection.bots === null ? (
                <T>All your bots, to push their work</T>
              ) : (
                botNames(connection.bots.map(({ name }) => name))
              )}
            </span>
          </span>
          <ConnectionState
            connection={connection}
            place={
              connection.id === current
                ? "now"
                : current !== undefined && !(later ?? []).includes(connection.id)
                  ? "next"
                  : null
            }
          />
        </li>
      ))}
    </Rows>
  );
}

function Checked(props: { readonly children: ReactNode }) {
  return (
    <span className="flex h-5 shrink-0 items-center gap-1.5 text-xs text-success-foreground">
      <CheckIcon aria-hidden className="size-3.5" />
      {props.children}
    </span>
  );
}

/** Where a step is among the others. */
export function StepState(props: { readonly place: "done" | "now" | "next" }) {
  const { place } = props;
  if (place === "done") {
    return (
      <Checked>
        <T context="a step">Done</T>
      </Checked>
    );
  }
  return (
    <span
      className={cn(
        "shrink-0 text-xs leading-5 text-muted-foreground",
        place === "now" && "text-foreground",
      )}
    >
      {place === "now" ? <T context="a step">Now</T> : <T context="a step">Next</T>}
    </span>
  );
}

function ConnectionState(props: {
  readonly connection: BotsConnection;
  readonly place: "now" | "next" | null;
}) {
  const { connection, place } = props;
  const quiet = "shrink-0 text-xs text-muted-foreground";
  switch (connection.signIn) {
    case "connected":
      return (
        <Checked>
          <T context="a sign-in">Connected</T>
        </Checked>
      );
    case "checking":
      return (
        <span className={cn(quiet, "flex items-center gap-1.5")}>
          <Spinner aria-hidden role={undefined} size="xs" />
          <T context="a sign-in">Checking</T>
        </span>
      );
    case "unknown":
      return (
        <span className={quiet}>
          <T context="a sign-in that did not answer">Not checked</T>
        </span>
      );
    default:
      if (place !== null) return <StepState place={place} />;
      return (
        <span className="shrink-0 text-xs text-warning-foreground">
          {connection.signIn === "expired" ? (
            <T context="a sign-in">Expired</T>
          ) : connection.signIn === "absent" ? (
            <T context="a program">Not installed</T>
          ) : (
            <T context="a sign-in">Not connected</T>
          )}
        </span>
      );
  }
}

/** A command to run in a terminal, shown whole. */
export function CommandLine(props: { readonly command: string }) {
  return (
    <code className="block rounded-lg bg-muted px-3 py-2.5 font-mono text-xs break-all select-all">
      {props.command}
    </code>
  );
}

/** Copies `text`; says so on the button, or that it could not. */
export function CopyButton(props: {
  readonly text: string;
  readonly primary?: boolean;
  /** Its size in a row or a small window; without it, it fills the width of a step. */
  readonly size?: "sm" | "default";
  readonly icon?: ReactNode;
  readonly children: ReactNode;
}) {
  const { size } = props;
  const [failed, setFailed] = useState(false);
  const { copyToClipboard, isCopied } = useCopyToClipboard<void>({
    onError: () => setFailed(true),
    onCopy: () => setFailed(false),
  });
  return (
    <>
      <Button
        {...(size === undefined ? { className: "w-full", size: "xl" } : { size })}
        variant={
          props.primary === true ? "default" : size === undefined ? "ghost-muted" : "outline"
        }
        {...(props.primary === true ? { "data-slot": "dialog-action" } : {})}
        onClick={() => copyToClipboard(props.text, undefined)}
      >
        {props.icon}
        {isCopied ? <T context="to the clipboard">Copied</T> : props.children}
      </Button>
      <span role="status" className="sr-only">
        {isCopied ? <T context="to the clipboard">Copied</T> : null}
      </span>
      {failed ? (
        <p role="alert" className="text-center text-xs text-destructive-foreground">
          <T>It could not be copied.</T>
        </p>
      ) : null}
    </>
  );
}

import { botSecretHolders } from "@yunoo/client-runtime/state/bot-secrets";
import type { BotSecret, EnvironmentId } from "@yunoo/contracts";
import { useGT, useLocale } from "gt-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { StillBotAvatar } from "../bots/BotAvatar";
import type { SecretTeam } from "./useSecretTeam";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Skeleton } from "../ui/skeleton";

const FACES = 3;

// The height of two lines, whatever the row says: its line between rows comes on top.
const LINES = "flex min-h-9.5 flex-col justify-center";
const ROW =
  "flex w-full items-center gap-4 px-3.5 py-2 text-start first:rounded-t-nd-panel last:rounded-b-nd-panel";

/** One key: its name, a line about it, and who gets it. With `onOpen` the whole row opens it. */
export function SecretRow(props: {
  readonly secret: BotSecret;
  /** In place of what the key is for. */
  readonly note?: string | undefined;
  readonly access: ReactNode;
  readonly onOpen?: (() => void) | undefined;
}) {
  const gt = useGT();
  const { secret } = props;
  const line =
    secret.value === "kept"
      ? (props.note ?? secret.description)
      : gt`No bot gets this key until you enter its value again.`;
  const content = (
    <>
      <span className={cn(LINES, "min-w-0 flex-1")}>
        <span className="block truncate font-mono text-nd-control text-nd-text">{secret.name}</span>
        {line === "" ? null : (
          <span
            className={cn(
              "block text-xs leading-4.5",
              secret.value === "kept" ? "truncate text-nd-text-muted" : "text-warning",
            )}
          >
            {line}
          </span>
        )}
      </span>
      <span className="flex shrink-0 items-center">{props.access}</span>
    </>
  );
  return props.onOpen === undefined ? (
    <div className={ROW}>{content}</div>
  ) : (
    <button
      type="button"
      onClick={props.onOpen}
      className={cn(
        ROW,
        "cursor-pointer outline-none hover:bg-nd-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
      )}
    >
      {content}
    </button>
  );
}

function AccessBadge({ children }: { readonly children: string }) {
  return (
    <span className="inline-flex h-5 items-center rounded-md border border-nd-line px-1.5 text-xs text-nd-text-muted">
      {children}
    </span>
  );
}

/** Who gets a key: every bot, none, or the faces of those it names. */
export function SecretAccess(props: {
  readonly environmentId: EnvironmentId;
  readonly secret: BotSecret;
  readonly team: SecretTeam;
}) {
  const gt = useGT();
  const locale = useLocale();
  const { access } = props.secret;
  if (access.type === "all") return <AccessBadge>{gt`All bots`}</AccessBadge>;
  if (access.type === "none") return <AccessBadge>{gt`No bot`}</AccessBadge>;
  const holders = botSecretHolders(access);
  const { bots, known } = props.team;
  if (!known) return null;
  const shown = bots.filter((bot) => holders.some((holder) => holder.id === bot.id));
  // A bot the server cannot read is not in the list, and has the key all the same.
  const unlisted = holders.filter((holder) => !bots.some((bot) => bot.id === holder.id));
  const names = new Intl.ListFormat(locale, { type: "conjunction" }).format([
    ...shown.map((bot) => bot.name),
    ...unlisted.map((holder) => holder.id),
  ]);
  // With no face to show, the first of them goes by its id.
  const [alone] = shown.length === 0 ? unlisted : [];
  const rest = holders.length - Math.max(1, Math.min(shown.length, FACES));
  return (
    <SharedTooltipTrigger
      label={names}
      render={
        <span role="img" aria-label={names} className="flex items-center gap-0.5">
          {shown.slice(0, FACES).map((bot) => (
            <StillBotAvatar key={bot.id} environmentId={props.environmentId} bot={bot} size={20} />
          ))}
          {alone === undefined ? null : (
            <span className="max-w-40 truncate text-xs text-nd-text-muted">{alone.id}</span>
          )}
          {rest > 0 ? (
            <span className="ms-0.5 text-xs text-nd-text-faint tabular-nums">+{rest}</span>
          ) : null}
        </span>
      }
    />
  );
}

/** The place of the keys until they come. */
export function SecretRowsLoading() {
  const gt = useGT();
  return (
    <div role="status" aria-label={gt`Loading keys`} className="divide-y divide-nd-line">
      {[40, 32, 44].map((width) => (
        <div key={width} className={cn(ROW, "justify-between")}>
          <span className={cn(LINES, "gap-2")}>
            <Skeleton className="h-3" style={{ width: `${width * 4}px` }} />
            <Skeleton className="h-2.5 w-28" />
          </span>
          <Skeleton className="size-5" />
        </div>
      ))}
    </div>
  );
}

/** A sentence in place of the keys, with what the person can do about it. */
export function SecretsNote(props: { readonly children: ReactNode; readonly action?: ReactNode }) {
  return (
    <div className="flex min-h-13.5 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3.5 py-2 text-nd-text-muted">
      <p>{props.children}</p>
      {props.action}
    </div>
  );
}

import type { Bot, EnvironmentId } from "@yunoo/contracts";
import type { ReactNode } from "react";

import { StillBotAvatar } from "../../bots/BotAvatar";

/** An item's page: its square, its name and one line, then what there is to do first with it. */
export function DetailHeader({
  tile,
  name,
  description,
  action,
  children,
}: {
  readonly tile: ReactNode;
  readonly name: string;
  readonly description: ReactNode;
  readonly action: ReactNode;
  /** Under the line, when something is wrong. */
  readonly children?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4.5 gap-y-3">
      {tile}
      <div className="min-w-0 flex-1 basis-48">
        <h1 className="text-xl leading-7 font-semibold wrap-anywhere">{name}</h1>
        <p className="text-nd-text-muted">{description}</p>
        {children}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">{action}</div>
    </div>
  );
}

/** Who has it on the left, what it does on the right; one under the other on a narrow page. */
export function DetailColumns({
  main,
  aside,
}: {
  readonly main: ReactNode;
  readonly aside: ReactNode;
}) {
  return (
    <div className="grid grid-cols-1 gap-7 @2xl:grid-cols-[minmax(0,1fr)_240px] @3xl:grid-cols-[minmax(0,1fr)_272px] @3xl:gap-10">
      <div className="flex min-w-0 flex-col gap-7">{main}</div>
      <div className="@container flex min-w-0 flex-col gap-7">{aside}</div>
    </div>
  );
}

export function DetailSection({
  title,
  end,
  children,
}: {
  readonly title: ReactNode;
  readonly end?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <div className="flex items-baseline gap-3">
        <h2 className="min-w-0 flex-1 truncate font-medium">{title}</h2>
        {end}
      </div>
      {children}
    </section>
  );
}

/** Rows in one frame, a line between them. */
export function RowFrame({ children }: { readonly children: ReactNode }) {
  return (
    <ul className="divide-y divide-nd-line overflow-hidden rounded-nd-panel border border-nd-line">
      {children}
    </ul>
  );
}

/** One bot and what it may do: its switch on the right. */
export function BotSwitchRow({
  environmentId,
  bot,
  name,
  note,
  busy = false,
  children,
}: {
  readonly environmentId: EnvironmentId;
  /** Undefined for a bot whose file cannot be read. */
  readonly bot: Bot | undefined;
  readonly name: string;
  readonly note?: ReactNode;
  readonly busy?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <li
      aria-busy={busy}
      className="flex min-h-10 items-center gap-2.5 px-3.5 py-1.5 aria-busy:opacity-60"
    >
      {bot === undefined ? (
        <span aria-hidden className="size-6 shrink-0 rounded-full border border-dashed" />
      ) : (
        <StillBotAvatar environmentId={environmentId} bot={bot} size={24} />
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate">{name}</span>
        {note === undefined ? null : (
          <span className="block text-xs text-nd-text-muted">{note}</span>
        )}
      </span>
      {children}
    </li>
  );
}

/** One fact: its name, then what it is. */
export function InfoRow({
  label,
  children,
}: {
  readonly label: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <li className="flex min-h-9 flex-wrap items-baseline gap-x-3 px-3.5 py-2">
      <span className="shrink-0">{label}</span>
      {/* A sentence goes under its label rather than in a column a few words wide. */}
      <span className="ms-auto min-w-0 text-end text-xs text-nd-text-muted wrap-anywhere">
        {children}
      </span>
    </li>
  );
}

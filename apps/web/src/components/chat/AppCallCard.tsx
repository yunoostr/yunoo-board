import {
  appCallCard,
  type AppCallField,
  type AppCallPart,
  type AppCallText,
} from "@yunoo/client-runtime/state/app-call-approval";
import type {
  AppCallApproval,
  BotId,
  EnvironmentId,
  ProviderApprovalDecision,
} from "@yunoo/contracts";
import { part, plural, T, useGT, useLocale, useMessages } from "gt-react";
import { TriangleAlertIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";

import { useAssetUrlState } from "~/assets/assetUrls";
import { cn } from "~/lib/utils";
import { useBotsOf } from "~/state/bots";
import { AppLogo, isBundled } from "../atelier/apps/AppLogo";
import { StillBotAvatar } from "../bots/BotAvatar";
import { Button, InlineButton } from "../ui/button";

const LOGOS = { _tag: "app-logos" } as const;

function Logo(props: {
  readonly app: AppCallApproval["app"];
  readonly environmentId: EnvironmentId | null;
}) {
  const logos = useAssetUrlState(isBundled(props.app.slug) ? null : props.environmentId, LOGOS);
  const url = logos._tag === "Success" ? logos.url : null;
  return (
    <span className="flex size-11 shrink-0 items-center justify-center rounded-xl border bg-background">
      <AppLogo
        // Whether this one is drawn for a light tile is not known here: every one gets it.
        app={{ slug: props.app.slug, name: props.app.name, darkLogo: true }}
        logos={url === null ? null : url.slice(0, url.lastIndexOf("/") + 1)}
      />
    </span>
  );
}

/** Text from outside, each piece kept to itself so none reorders the next. */
function Parts({ parts }: { readonly parts: ReadonlyArray<AppCallPart> }) {
  return parts.map((piece, index) =>
    piece.mark ? (
      <bdi
        // oxlint-disable-next-line react/no-array-index-key -- parts never reorder and two may read alike
        key={index}
        data-mark
        className="mx-px rounded-sm bg-warning-surface box-decoration-clone px-1 font-mono text-xs text-warning-foreground"
      >
        {piece.text}
      </bdi>
    ) : (
      // oxlint-disable-next-line react/no-array-index-key -- parts never reorder and two may read alike
      <bdi key={index}>{piece.text}</bdi>
    ),
  );
}

export function CallText({ text, name }: { readonly text: AppCallText; readonly name: string }) {
  const gt = useGT();
  const locale = useLocale();
  const id = useId();
  const [open, setOpen] = useState(false);
  const cut = text.start !== null && !open;
  return (
    <>
      <span
        id={id}
        className={cn("block whitespace-pre-wrap", text.code && "font-mono text-xs leading-5")}
      >
        {text.date === null ? null : (
          <span className="me-2">
            {new Intl.DateTimeFormat(locale, {
              dateStyle: "full",
              ...(text.date.time ? { timeStyle: "short" } : {}),
              timeZone: "UTC",
            }).format(text.date.at)}
          </span>
        )}
        <span
          className={text.date === null ? undefined : "font-mono text-xs text-muted-foreground"}
        >
          <Parts parts={cut ? text.start : text.parts} />
          {cut ? " …" : null}
        </span>
      </span>
      {text.start === null ? null : (
        <span className="mt-1 flex flex-wrap items-center gap-x-2 text-sm">
          {cut ? (
            <span className="text-warning-foreground">
              {gt`${plural(
                { count: text.hidden },
                {
                  one: part`Text cut: ${{ hidden: text.hidden.toLocaleString(locale) }} more character.`,
                  other: part`Text cut: ${{ hidden: text.hidden.toLocaleString(locale) }} more characters.`,
                },
              )}`}
            </span>
          ) : null}
          <InlineButton
            aria-expanded={open}
            aria-controls={id}
            aria-label={
              open ? gt`Show less of ${{ field: name }}` : gt`Show all of ${{ field: name }}`
            }
            onClick={() => setOpen(!open)}
          >
            {open ? <T>Show less</T> : <T>Show all</T>}
          </InlineButton>
        </span>
      )}
    </>
  );
}

function Warning({ children }: { readonly children: ReactNode }) {
  return (
    <span className="flex items-start gap-2 text-sm text-warning-foreground">
      <TriangleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0">{children}</span>
    </span>
  );
}

function Row({ field }: { readonly field: AppCallField }) {
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3 py-2 @max-md:grid-cols-1 @max-md:gap-0.5">
      <dt className="text-sm text-muted-foreground wrap-anywhere">{field.label}</dt>
      <dd className="min-w-0 overflow-hidden text-sm select-text wrap-anywhere">
        <CallText text={field.text} name={field.label} />
        {field.address && field.text.lookAlike ? (
          <span className="mt-1.5 block">
            <Warning>
              <T>
                A letter in this address looks like another one: it may not be the right person. It
                is shown with its code.
              </T>
            </Warning>
          </span>
        ) : null}
      </dd>
    </div>
  );
}

/**
 * A bot's call to an app, for the person to allow or refuse: who asks, with which account, and
 * everything that is sent. Its words are Yunoo's; what comes from the bot or the app is set apart
 * from them and cannot hide or pass for them.
 */
export function AppCallCard(props: {
  readonly appCall: AppCallApproval;
  readonly environmentId: EnvironmentId | null;
  /** Unset where nobody answers. */
  readonly onAnswer?: ((decision: ProviderApprovalDecision) => void) | undefined;
  /** Shown but not pressable: an answer on its way, or a person who may not answer. */
  readonly disabled: boolean;
  /** False for a request this version does not know how to accept: it can only be refused. */
  readonly canAllow?: boolean;
  /** In place of the buttons, when an answer has nowhere to go. */
  readonly closed?: ReactNode;
  readonly error?: string | null;
}) {
  const { appCall, environmentId } = props;
  const m = useMessages();
  const titleId = useId();
  const { bots } = useBotsOf(environmentId);
  const card = appCallCard(appCall, m);
  const avatar = (id: BotId, size: number) => {
    const bot = bots.find((candidate) => candidate.id === id);
    return bot === undefined ? null : (
      <StillBotAvatar environmentId={environmentId} bot={bot} size={size} />
    );
  };
  const { onAnswer } = props;
  return (
    <section
      role="group"
      aria-labelledby={titleId}
      data-approval-detail="app-call"
      className="@container isolate min-w-0 overflow-hidden rounded-2xl border bg-card/50 font-sans text-foreground"
    >
      <header className="flex items-start gap-3.5 px-5 pt-5 pb-4">
        <Logo app={appCall.app} environmentId={environmentId} />
        <div className="min-w-0 flex-1">
          <h3 id={titleId} className="text-base leading-snug font-semibold wrap-anywhere">
            {card.title}
          </h3>
          <p className="mt-0.5 text-sm text-muted-foreground wrap-anywhere">{card.where}</p>
          {card.tool === null ? null : (
            <p className="mt-0.5 font-mono text-xs text-muted-foreground select-text wrap-anywhere">
              {card.tool}
            </p>
          )}
        </div>
        {avatar(appCall.bot.id, 34)}
      </header>
      {card.askers.length === 0 ? null : (
        <ul className="mx-5 mb-4 flex flex-col gap-2 rounded-xl bg-accent px-3 py-2.5 text-sm">
          {card.askers.map(({ id, said }) => (
            <li key={id} className="flex items-center gap-2.5">
              {avatar(id, 22)}
              <span className="min-w-0 wrap-anywhere">{said.join(" ")}</span>
            </li>
          ))}
        </ul>
      )}
      {card.warnings.map((warning) => (
        <p key={warning} className="mx-5 mb-4">
          <Warning>{warning}</Warning>
        </p>
      ))}
      {card.tool === null || card.rows.length + card.texts.length === 0 ? null : (
        <p className="mx-5 border-t py-2.5 text-sm text-muted-foreground">
          <T>Sent to the app, in its own words</T>
        </p>
      )}
      {card.rows.length === 0 ? null : (
        <dl className="mx-5 divide-y border-t">
          {card.rows.map((field, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- rows never reorder and two may share a label
            <Row key={index} field={field} />
          ))}
        </dl>
      )}
      {card.texts.map((field, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- texts never reorder and two may share a label
        <div key={index} className="mx-5 border-t pt-3 pb-4">
          <div className="text-sm text-muted-foreground wrap-anywhere">{field.label}</div>
          {/* The rule beside it says where the text ends: a line of it is no line of the card. */}
          <div className="mt-2 overflow-hidden border-s-2 ps-3 text-sm leading-relaxed select-text wrap-anywhere">
            <CallText text={field.text} name={field.label} />
          </div>
        </div>
      ))}
      {card.more.length === 0 && card.empty.length === 0 ? null : (
        <div className="mx-5 border-t py-3 text-sm text-muted-foreground">
          {card.more.length === 0 ? null : (
            <>
              <p>
                <T>Also sent to the app, in its own words</T>
              </p>
              <dl className="mt-1.5 mb-2 flex flex-col gap-1 last:mb-0">
                {card.more.map((field, index) => (
                  // oxlint-disable-next-line react/no-array-index-key -- fields never reorder and two names may read alike
                  <div key={index} className="flex min-w-0 flex-wrap gap-x-2">
                    <dt className="font-mono text-xs leading-5 wrap-anywhere">{field.label}</dt>
                    <dd className="min-w-0 overflow-hidden text-foreground select-text wrap-anywhere">
                      <CallText text={field.text} name={field.label} />
                    </dd>
                  </div>
                ))}
              </dl>
            </>
          )}
          {card.empty.map((sentence) => (
            <p key={sentence} className="wrap-anywhere">
              {sentence}
            </p>
          ))}
        </div>
      )}
      <footer className="flex flex-wrap items-center justify-end gap-2.5 border-t px-5 py-3.5">
        {props.closed === undefined ? (
          <>
            <span className="me-auto text-sm text-muted-foreground @max-md:w-full">
              {card.once}
            </span>
            {onAnswer === undefined ? null : (
              <>
                <Button
                  variant="outline"
                  disabled={props.disabled}
                  onClick={() => onAnswer("decline")}
                >
                  {card.refuse}
                </Button>
                {props.canAllow === false ? null : (
                  <Button disabled={props.disabled} onClick={() => onAnswer("accept")}>
                    {card.allow}
                  </Button>
                )}
              </>
            )}
          </>
        ) : (
          <p role="status" className="me-auto text-sm text-muted-foreground">
            {props.closed}
          </p>
        )}
        {props.error ? (
          <p role="alert" className="w-full text-sm text-destructive wrap-anywhere">
            {props.error}
          </p>
        ) : null}
      </footer>
    </section>
  );
}

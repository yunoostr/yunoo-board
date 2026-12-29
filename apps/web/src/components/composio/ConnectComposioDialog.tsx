import {
  isAtomCommandOutcomeUnknown,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import {
  type ComposioApps,
  ComposioKeyError,
  type ComposioSetKeyInput,
  type ComposioSetKeyResult,
  type EnvironmentId,
} from "@yunoo/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { part, plural, T, useGT, Var } from "gt-react";
import { ArrowUpRightIcon, CheckIcon, EllipsisIcon } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import { composioEnvironment } from "~/state/composio";
import { useAtomCommand } from "~/state/use-atom-command";
import { SecretInput } from "../settings/SecretInput";
import { Button } from "../ui/button";
import { Dialog, DialogDescription, DialogPopup, DialogTitle } from "../ui/dialog";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { YunooMark } from "../YunooMark";
import { AppTile, ComposioTile, SHOWN_LOGOS } from "./ComposioLogos";
import { COMPOSIO_PRIVACY_URL, COMPOSIO_URL } from "./composioLinks";

const isKeyError = Schema.is(ComposioKeyError);

/** Why a key was not taken; `cut` when the server's answer never came, `other` when it is unknown. */
type KeyProblem = ComposioKeyError["reason"] | "cut" | "other";

type Step =
  | { readonly kind: "intro" }
  | {
      readonly kind: "key";
      readonly problem: KeyProblem | null;
      /** The person stopped the check, and nothing was saved. */
      readonly stopped?: boolean;
    }
  | { readonly kind: "checking"; readonly stopping: boolean }
  /** The key was saved before the person's cancellation reached the server. */
  | { readonly kind: "saved-anyway" }
  | {
      readonly kind: "confirm";
      readonly ask: Extract<ComposioSetKeyResult, { readonly _tag: "confirm" }>;
    }
  | {
      readonly kind: "done";
      readonly saved: Extract<ComposioSetKeyResult, { readonly _tag: "saved" }>;
    };

/**
 * Explains Composio, takes its key, and shows what it opens. The key leaves this window only for
 * the server that checks it, and is dropped with the window. Mount it to open it.
 */
export function ConnectComposioDialog(props: {
  readonly environmentId: EnvironmentId;
  /** The computer that keeps the key, by its name. */
  readonly environmentLabel: string;
  /** `change` starts at the key: the person knows Composio already. */
  readonly mode: "connect" | "change";
  readonly onClose: () => void;
}) {
  const { environmentId } = props;
  const [step, setStep] = useState<Step>(
    props.mode === "change" ? { kind: "key", problem: null } : { kind: "intro" },
  );
  const [key, setKey] = useState("");
  const running = useRef<AbortController | null>(null);
  const closed = useRef(false);
  const saveKey = useAtomCommand(composioEnvironment.setKey, { reportFailure: false });
  const readSavedAt = useAtomCommand(composioEnvironment.keySavedAt, { reportFailure: false });
  const readAfterCancel = useAtomCommand(composioEnvironment.keySavedAtAfterCancel, {
    reportFailure: false,
  });
  const savedAnyway = useSavedAnywayText();
  const problemText = useProblemText(props.environmentLabel);
  const navigate = useNavigate();

  const close = () => {
    closed.current = true;
    running.current?.abort();
    props.onClose();
  };
  /** A cancellation can cross the save: says what the server did, here or once the window is gone. */
  const settleStopped = async (before: number | null | undefined) => {
    const now = await readAfterCancel({ environmentId, input: {} });
    const outcome =
      now._tag !== "Success" || before === undefined
        ? "unknown"
        : now.value !== null && now.value !== before
          ? "saved"
          : "unchanged";
    if (closed.current) {
      if (outcome === "saved") {
        toastManager.add({ type: "success", ...savedAnyway });
      } else if (outcome === "unknown") {
        toastManager.add({ type: "warning", title: problemText("cut") });
      }
      return;
    }
    if (outcome === "saved") {
      setKey("");
      setStep({ kind: "saved-anyway" });
    } else {
      setStep({
        kind: "key",
        problem: outcome === "unknown" ? "cut" : null,
        stopped: outcome === "unchanged",
      });
    }
  };
  const verify = async (confirmedLosing: ComposioSetKeyInput["confirmedLosing"]) => {
    const controller = new AbortController();
    running.current = controller;
    setStep({ kind: "checking", stopping: false });
    const known = await readSavedAt({ environmentId, input: {} }, { signal: controller.signal });
    if (controller.signal.aborted) {
      // Nothing was sent yet.
      if (!closed.current) setStep({ kind: "key", problem: null, stopped: true });
      return;
    }
    const result = await saveKey(
      { environmentId, input: { key: Redacted.make(key), confirmedLosing } },
      { signal: controller.signal },
    );
    running.current = null;
    if (controller.signal.aborted) {
      await settleStopped(known._tag === "Success" ? known.value : undefined);
      return;
    }
    if (result._tag === "Success") {
      if (result.value._tag === "confirm") {
        setStep({ kind: "confirm", ask: result.value });
        return;
      }
      setKey("");
      setStep({ kind: "done", saved: result.value });
      return;
    }
    const error = squashAtomCommandFailure(result);
    setStep({
      kind: "key",
      problem: isKeyError(error)
        ? error.reason
        : isAtomCommandOutcomeUnknown(result)
          ? "cut"
          : "other",
    });
  };
  const openApps = () => {
    close();
    void navigate({ to: "/atelier", search: { env: environmentId, tab: "apps" } });
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup className="max-w-md">
        <div className="scrollbar-gutter-both flex min-h-0 flex-col items-center gap-5 overflow-y-auto px-6 pt-10 pb-6 text-center sm:px-8">
          {step.kind === "intro" ? (
            <IntroStep onKey={() => setStep({ kind: "key", problem: null })} />
          ) : step.kind === "key" ? (
            <KeyStep
              value={key}
              problem={step.problem}
              stopped={step.stopped === true}
              environmentLabel={props.environmentLabel}
              onChange={(value) => {
                setKey(value);
                if (step.problem !== null || step.stopped) setStep({ kind: "key", problem: null });
              }}
              onSubmit={() => void verify([])}
            />
          ) : step.kind === "checking" ? (
            <CheckingStep
              stopping={step.stopping}
              onCancel={() => {
                running.current?.abort();
                setStep({ kind: "checking", stopping: true });
              }}
            />
          ) : step.kind === "confirm" ? (
            <ConfirmStep
              ask={step.ask}
              onCancel={close}
              onConfirm={() =>
                void verify(
                  step.ask.bots.flatMap((bot) =>
                    bot.accountIds.map((accountId) => ({ botId: bot.id, accountId })),
                  ),
                )
              }
            />
          ) : step.kind === "saved-anyway" ? (
            <SavedAnywayStep onOpenApps={openApps} />
          ) : (
            <DoneStep saved={step.saved} onOpenApps={openApps} />
          )}
        </div>
      </DialogPopup>
    </Dialog>
  );
}

function Logos() {
  return (
    <div className="flex items-center gap-3">
      <YunooMark className="size-12 rounded-xl" />
      <EllipsisIcon aria-hidden className="size-5 text-muted-foreground/60" />
      <ComposioTile className="size-12" />
    </div>
  );
}

function StepText(props: { readonly title: ReactNode; readonly children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <DialogTitle>{props.title}</DialogTitle>
      {props.children === undefined ? null : (
        <DialogDescription>{props.children}</DialogDescription>
      )}
    </div>
  );
}

function IntroStep(props: { readonly onKey: () => void }) {
  return (
    <>
      <Logos />
      <StepText title={<T>Connect your apps with Composio</T>}>
        <T>
          Composio links the apps you use. You connect each account once, then choose here what each
          bot may do with it.
        </T>
      </StepText>
      <div className="flex flex-wrap justify-center gap-2">
        {SHOWN_LOGOS.map((slug) => (
          <AppTile key={slug} slug={slug} />
        ))}
      </div>
      <div className="flex w-full flex-col gap-2">
        <Button
          autoFocus
          size="lg"
          // The person comes back here with the key.
          onClick={props.onKey}
          render={<a href={COMPOSIO_URL} target="_blank" rel="noreferrer" />}
        >
          <T>Open Composio</T>
          <ArrowUpRightIcon aria-hidden />
        </Button>
        <Button size="lg" variant="ghost" onClick={props.onKey}>
          <T>I already have a key</T>
        </Button>
      </div>
      <p className="text-xs text-pretty text-muted-foreground">
        <T>
          When a bot uses an app, the request goes through Composio's servers.{" "}
          <a
            href={COMPOSIO_PRIVACY_URL}
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-2"
          >
            What they keep
          </a>
        </T>
      </p>
    </>
  );
}

function useProblemText(environmentLabel: string) {
  const gt = useGT();
  return (problem: KeyProblem): string => {
    switch (problem) {
      case "connect-key":
        return gt`This key starts with ck_: it is a Composio Connect key. Take a project key, which starts with ak_. In Composio, open Settings, then your project's API Keys.`;
      case "rejected-key":
        return gt`Composio does not recognize this key. Copy it again in full.`;
      case "missing-permission":
        return gt`This key does not let Yunoo read your apps. In Composio, create one with every permission.`;
      case "limit":
        return gt`Composio is taking no more requests from this account for now. The key was not saved. Try again later.`;
      case "unavailable":
        return gt`Composio could not check the key just now. It was not saved. Try again in a moment.`;
      case "file-busy":
        return gt`Another program on ${{ environment: environmentLabel }} is holding the key file. The key was not saved. Try again in a moment.`;
      case "off":
        return gt`Apps are turned off on ${{ environment: environmentLabel }}. Turn them on in Settings, under Labs.`;
      case "cut":
        return gt`The connection to ${{ environment: environmentLabel }} was cut before it answered. The key may be saved: Settings, then Composio, tells you.`;
      case "storage":
      case "other":
        return gt`${{ environment: environmentLabel }} could not save the key. Try again in a moment.`;
    }
  };
}

function KeyStep(props: {
  readonly value: string;
  readonly problem: KeyProblem | null;
  readonly stopped: boolean;
  readonly environmentLabel: string;
  readonly onChange: (value: string) => void;
  readonly onSubmit: () => void;
}) {
  const gt = useGT();
  const problemText = useProblemText(props.environmentLabel);
  return (
    <>
      <Logos />
      <StepText title={<T>Paste your key</T>}>
        <T>In Composio, open Settings, then your project's API Keys, and create a key.</T>
      </StepText>
      <form
        className="flex w-full flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (props.value.trim() !== "") props.onSubmit();
        }}
      >
        <div className="flex flex-col gap-2 text-start">
          <SecretInput
            autoFocus
            size="lg"
            value={props.value}
            onChange={(event) => props.onChange(event.target.value)}
            placeholder="ak_…"
            aria-label={gt`Composio key`}
            aria-invalid={props.problem !== null}
            aria-describedby="composio-key-note"
          />
          <p
            id="composio-key-note"
            role={props.problem === null ? undefined : "alert"}
            className={
              props.problem === null
                ? "text-xs text-muted-foreground"
                : "text-xs text-destructive-foreground"
            }
          >
            {props.problem === null && props.stopped ? (
              <T>You stopped the check. Nothing has changed.</T>
            ) : props.problem === null ? (
              <T>
                It stays on <Var>{props.environmentLabel}</Var> and is never given to a bot.
              </T>
            ) : (
              problemText(props.problem)
            )}
          </p>
        </div>
        <div className="flex flex-col gap-2">
          <Button type="submit" size="lg" disabled={props.value.trim() === ""}>
            <T context="button, checks a key">Check</T>
          </Button>
          <Button
            size="lg"
            variant="ghost"
            render={<a href={COMPOSIO_URL} target="_blank" rel="noreferrer" />}
          >
            <T>Open Composio again</T>
            <ArrowUpRightIcon aria-hidden />
          </Button>
        </div>
      </form>
    </>
  );
}

function CheckingStep(props: { readonly stopping: boolean; readonly onCancel: () => void }) {
  return (
    <>
      <Logos />
      <Spinner className="size-6" />
      <StepText title={<T context="a key is being checked">Checking</T>}>
        <T>Yunoo is asking Composio about the apps this key opens.</T>
      </StepText>
      <Button
        autoFocus
        size="lg"
        variant="ghost"
        className="w-full"
        disabled={props.stopping}
        onClick={props.onCancel}
      >
        <T>Cancel</T>
      </Button>
    </>
  );
}

function ConfirmStep(props: {
  readonly ask: Extract<ComposioSetKeyResult, { readonly _tag: "confirm" }>;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}) {
  return (
    <>
      <Logos />
      <StepText title={<T>Some bots lose their apps</T>}>
        <T>
          This key does not open every account your bots may use. With it, these bots no longer
          reach some of their apps:
        </T>
      </StepText>
      <ul className="flex max-h-48 w-full flex-col gap-1 overflow-y-auto text-start text-sm">
        {props.ask.bots.map((bot) => (
          <li key={bot.id} className="rounded-lg border px-3 py-2 wrap-anywhere">
            {bot.name}
          </li>
        ))}
      </ul>
      <p className="text-xs text-pretty text-muted-foreground">
        <T>
          Nothing has changed yet. Their rights stay in Yunoo: a key that opens those accounts gives
          them back.
        </T>
      </p>
      <div className="flex w-full flex-col gap-2">
        <Button autoFocus size="lg" onClick={props.onCancel}>
          <T>Cancel</T>
        </Button>
        <Button size="lg" variant="destructive-outline" onClick={props.onConfirm}>
          <T>Use this key anyway</T>
        </Button>
      </div>
    </>
  );
}

function SavedMark() {
  return (
    <span className="flex size-12 items-center justify-center rounded-full bg-success/16 text-success-foreground">
      <CheckIcon aria-hidden className="size-6" />
    </span>
  );
}

function useSavedAnywayText() {
  const gt = useGT();
  return {
    title: gt`The new key is saved`,
    description: gt`It was saved just before you stopped. To change it again, open Settings, then Composio.`,
  };
}

function SavedAnywayStep(props: { readonly onOpenApps: () => void }) {
  const { title, description } = useSavedAnywayText();
  return (
    <>
      <SavedMark />
      <StepText title={title}>{description}</StepText>
      <Button autoFocus size="lg" className="w-full" onClick={props.onOpenApps}>
        <T>See my apps</T>
      </Button>
    </>
  );
}

function DoneStep(props: {
  readonly saved: Extract<ComposioSetKeyResult, { readonly _tag: "saved" }>;
  readonly onOpenApps: () => void;
}) {
  const gt = useGT();
  const expiredText = useExpiredText();
  const { linked, botsHaveAccess } = props.saved;
  const count = linked.apps.length;
  const nothing = count === 0 && linked.expired === 0;
  return (
    <>
      <SavedMark />
      {count === 0 ? (
        <StepText title={<T>Composio is connected</T>}>
          {nothing ? (
            <T>Now connect a first app, then choose which bots may use it.</T>
          ) : (
            expiredText(linked.expired)
          )}
        </StepText>
      ) : (
        <StepText
          title={gt`${plural({ count }, { one: "Your app is here", other: part`Your ${{ count }} apps are here` })}`}
        >
          {botsHaveAccess ? (
            <T>The bots you had allowed can use them.</T>
          ) : (
            <T>No bot has access to them yet.</T>
          )}
        </StepText>
      )}
      {count === 0 ? null : <LinkedApps linked={linked} />}
      {count > 0 && linked.expired > 0 ? (
        <p className="text-xs text-muted-foreground">{expiredText(linked.expired)}</p>
      ) : null}
      <Button autoFocus size="lg" className="w-full" onClick={props.onOpenApps}>
        {nothing ? <T>Connect a first app</T> : <T>See my apps</T>}
      </Button>
    </>
  );
}

export function useExpiredText() {
  const gt = useGT();
  return (count: number) =>
    gt`${plural({ count }, { one: "One account needs a new sign-in.", other: part`${{ count }} accounts need a new sign-in.` })}`;
}

export function useAccountsText() {
  const gt = useGT();
  return (count: number) =>
    gt`${plural({ count }, { one: part`${{ count }} account`, other: part`${{ count }} accounts` })}`;
}

function LinkedApps(props: { readonly linked: ComposioApps }) {
  const accountsText = useAccountsText();
  return (
    <ul className="flex max-h-64 w-full flex-col divide-y overflow-y-auto rounded-xl border text-start">
      {props.linked.apps.map((app) => (
        <li key={app.slug} className="flex min-w-0 items-center gap-3 px-3 py-2.5">
          <AppTile slug={app.slug} name={app.name} className="size-8" />
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{app.name}</span>
          <span className="max-w-1/2 truncate text-xs text-muted-foreground">
            {app.accounts > 1 ? accountsText(app.accounts) : app.label}
          </span>
        </li>
      ))}
    </ul>
  );
}

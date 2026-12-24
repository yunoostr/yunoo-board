import {
  AUTOMATION_CALL_REASONS,
  AUTOMATION_TRIGGER_ID,
  AutomationGraphError,
  type AutomationCallWait,
  type AutomationHook,
  type AutomationId,
  type AutomationTrigger,
  type EnvironmentId,
} from "@yunoo/contracts";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import { isLocalLoopbackHost } from "@yunoo/shared/hostClassification";
import * as Schema from "effect/Schema";
import { msg, part, plural, useGT, useMessages } from "gt-react";
import { CheckIcon, ChevronDownIcon, CopyIcon, PlayIcon, TriangleAlertIcon } from "lucide-react";
import { type ReactNode, use, useEffect, useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useClientSettings } from "~/hooks/useSettings";
import { useStableCallback } from "~/hooks/useStableCallback";
import { automationEnvironment } from "~/state/automations";
import { useEnvironmentHttpBaseUrl } from "~/state/environments";
import { useEnvironmentPresentation } from "~/state/presentation";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { formatDayAwareTimestamp, formatShortTimestamp } from "~/timestampFormat";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { callInfoName, callPaths, shownAddress } from "./automationCall.logic";
import { Missing, StillToFill } from "./automationFields";
import { exampleOf } from "./automationInfos";

type CallTrigger = Extract<AutomationTrigger, { readonly type: "webhook" }>;
type ReceivedCall = Extract<AutomationCallWait, { readonly kind: "received" }>;

/** The automation a call starts, as its editor knows it. */
export interface CalledAutomation {
  readonly id: AutomationId;
  /** What a call does now besides showing: starts it, waits for it to be on again, or nothing. */
  readonly onCall: "starts" | "waits" | "shows";
  /** Whether this device may change it, which reading its address asks too. */
  readonly mayWrite: boolean;
  /** A key was saved: what was refused for want of one no longer is. */
  readonly onKeySaved: () => void;
}

const FIELDS_SHOWN = 6;
const EVENTS_SHOWN = 5;
const isRefusedGraph = Schema.is(AutomationGraphError);

function Section(props: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section aria-label={props.title} className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">{props.title}</h3>
      {props.children}
    </section>
  );
}

/** What a call did, in a sentence. */
function useOutcomeText() {
  const gt = useGT();
  return ({ outcome, signature }: ReceivedCall) => {
    switch (outcome) {
      case "started":
        return gt`It started the automation.`;
      case "shown":
        return gt`It started nothing: the automation is not on.`;
      case "held":
        return gt`The automation is paused: this call waits with the others.`;
      case "skipped":
        return gt`It started nothing: a run was still going on.`;
      case "duplicate":
        return gt`It is the same call as before: it started nothing more.`;
      case "queueFull":
        return gt`It started nothing: too many are already waiting.`;
      case "failed":
        return gt`The automation could not start.`;
      case "refused":
        return signature === "invalid"
          ? gt`Refused: its signature is missing or wrong. Check that the secret key is the one your service gives.`
          : gt`Refused: the reason is below, with the calls that started nothing.`;
    }
  };
}

/** One call as it came: its first fields, what it did, and the way to keep it as the example. */
function CallCard(props: {
  readonly environmentId: EnvironmentId;
  readonly id: AutomationId;
  readonly received: ReceivedCall;
}) {
  const gt = useGT();
  const { environmentId, id, received } = props;
  const { call, callId, signature } = received;
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const outcomeText = useOutcomeText();
  const keepExample = useAtomCommand(automationEnvironment.keepExample, { reportFailure: false });
  const examples = useEnvironmentQuery(
    automationEnvironment.examples({ environmentId, input: { id } }),
  );
  const [kept, setKept] = useState<"no" | "sending" | "yes" | "failed">("no");
  const fields = callPaths(call).flatMap((path) => {
    const value = exampleOf(
      { [AUTOMATION_TRIGGER_ID]: call },
      { step: AUTOMATION_TRIGGER_ID, path },
    );
    return value === null ? [] : [{ path, value }];
  });
  const more = fields.length - FIELDS_SHOWN;
  const keep = async () => {
    if (callId === undefined) return;
    setKept("sending");
    const result = await keepExample({ environmentId, input: { id, callId } });
    if (result._tag !== "Success") return setKept("failed");
    setKept("yes");
    examples.refresh();
  };
  return (
    <div className="flex flex-col rounded-lg border text-sm">
      <div role="status" className="flex flex-col gap-1 px-3 py-2.5">
        <div className="flex items-center gap-2">
          {signature === "invalid" || received.outcome === "refused" ? (
            <TriangleAlertIcon aria-hidden className="size-4 shrink-0 text-warning-foreground" />
          ) : (
            <CheckIcon aria-hidden className="size-4 shrink-0 text-success-foreground" />
          )}
          <span className="flex-1 font-medium">
            {gt`Call received at ${{ time: formatShortTimestamp(call.receivedAt, timestampFormat) }}`}
          </span>
          {signature === "notChecked" ? null : (
            <span className="text-xs text-muted-foreground">
              {signature === "verified" ? gt`Signature checked` : gt`Wrong signature`}
            </span>
          )}
        </div>
        <p className="text-muted-foreground">{outcomeText(received)}</p>
      </div>
      {fields.length === 0 ? (
        <p className="border-t px-3 py-2.5 text-muted-foreground">{gt`It brought nothing else.`}</p>
      ) : (
        <dl className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-3 gap-y-1.5 border-t px-3 py-2.5">
          {fields.slice(0, FIELDS_SHOWN).map(({ path, value }) => (
            <div key={path.join("/")} className="contents">
              <dt className="truncate text-muted-foreground">
                {path.length > 1 ? callInfoName(path.slice(1)) : gt`What it sent`}
              </dt>
              <dd className="truncate">{value}</dd>
            </div>
          ))}
          {more <= 0 ? null : (
            <p className="col-span-2 text-xs text-muted-foreground">
              {gt`${plural(
                { count: more },
                {
                  one: part`And ${{ count: more }} other info`,
                  other: part`And ${{ count: more }} other infos`,
                },
              )}`}
            </p>
          )}
        </dl>
      )}
      {signature === "invalid" ? null : (
        <div className="flex flex-col gap-2 border-t px-3 py-2.5">
          {callId === undefined ? (
            <p className="text-xs text-muted-foreground">
              {gt`This call is too big to be kept as the example.`}
            </p>
          ) : kept === "yes" ? (
            <p role="status" className="flex items-center gap-2">
              <CheckIcon aria-hidden className="size-4 shrink-0 text-success-foreground" />
              {gt`Kept as the example: the next steps can use what it brings.`}
            </p>
          ) : (
            <>
              <Button
                size="sm"
                className="self-start"
                disabled={kept === "sending"}
                onClick={() => void keep()}
              >
                {gt`Keep as the example`}
              </Button>
              <p className="text-xs text-muted-foreground">
                {kept === "failed"
                  ? gt`This call could not be kept. Wait for another one.`
                  : gt`The next steps can then use what it brings.`}
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Listens for as long as it is on the screen, two minutes at most, then shows what came. */
function Listening(props: {
  readonly environmentId: EnvironmentId;
  readonly id: AutomationId;
  readonly onStop: () => void;
}) {
  const gt = useGT();
  const { environmentId, id } = props;
  const wait = useEnvironmentQuery(
    automationEnvironment.waitForCall({ environmentId, input: { id } }),
  );
  const again = (
    <Button variant="outline" size="sm" className="self-start" onClick={wait.refresh}>
      <PlayIcon />
      {gt`Wait for another call`}
    </Button>
  );
  if (wait.error !== null) {
    return (
      <>
        <p role="status" className="text-sm text-muted-foreground">
          {gt`Yunoo no longer listens: the connection was lost.`}
        </p>
        {again}
      </>
    );
  }
  if (wait.data?.kind === "received") {
    return (
      <>
        <CallCard
          key={`${wait.data.call.receivedAt} ${wait.data.callId ?? ""}`}
          environmentId={environmentId}
          id={id}
          received={wait.data}
        />
        {again}
      </>
    );
  }
  if (wait.data?.kind === "ended") {
    return (
      <>
        <p role="status" className="text-sm text-muted-foreground">
          {gt`No call came in two minutes. Check that your service calls the address above.`}
        </p>
        {again}
      </>
    );
  }
  return (
    <div className="flex items-center gap-2 text-sm">
      <Spinner size="sm" tone="muted" />
      <span role="status" className="flex-1">{gt`Waiting for a call, for two minutes…`}</span>
      <Button variant="outline" size="sm" onClick={props.onStop}>
        {gt`Stop waiting`}
      </Button>
    </div>
  );
}

/** Waits for one call, and says beforehand what that call does. */
function TryCall(props: {
  readonly environmentId: EnvironmentId;
  readonly called: CalledAutomation;
}) {
  const gt = useGT();
  const { called } = props;
  const [listening, setListening] = useState(false);
  return (
    <Section title={gt`Try it`}>
      <p className="text-sm text-muted-foreground">
        {called.onCall === "starts"
          ? gt`Make your service call: what it sends shows here. The automation is on, so the call starts it too.`
          : called.onCall === "waits"
            ? gt`Make your service call: what it sends shows here. The automation is paused, so the call waits with the others.`
            : gt`Make your service call: what it sends shows here, and starts nothing.`}
      </p>
      {listening ? (
        <Listening
          environmentId={props.environmentId}
          id={called.id}
          onStop={() => setListening(false)}
        />
      ) : (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => setListening(true)}
        >
          <PlayIcon />
          {gt`Wait for a call`}
        </Button>
      )}
    </Section>
  );
}

/** The calls turned away or received again, latest first: none of them made a run to look at. */
function CallsThatStartedNothing(props: {
  readonly environmentId: EnvironmentId;
  readonly id: AutomationId;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { data } = useEnvironmentQuery(
    automationEnvironment.events({ environmentId: props.environmentId, input: { id: props.id } }),
  );
  const events = (data?.events ?? [])
    .filter((event) => event.kind === "refused" || event.kind === "duplicate")
    .slice(0, EVENTS_SHOWN);
  const reasons = new Map<string, string>([
    [AUTOMATION_CALL_REASONS.tooMany, gt`More than 60 calls in a minute`],
    [AUTOMATION_CALL_REASONS.badlySigned, gt`Signature missing or wrong`],
    [AUTOMATION_CALL_REASONS.off, gt`The automation was not on`],
    [AUTOMATION_CALL_REASONS.notStarted, gt`The automation could not start`],
    [AUTOMATION_CALL_REASONS.duplicate, gt`Same call received again`],
    [AUTOMATION_CALL_REASONS.heldFull, gt`Too many calls were already waiting`],
  ]);
  if (events.length === 0) return null;
  return (
    <Section title={gt`Calls that started nothing`}>
      <ul className="flex flex-col gap-1.5 text-sm">
        {events.map((event) => (
          <li key={`${event.kind} ${event.reason} ${event.firstAt}`} className="flex gap-3">
            <span className="min-w-0 flex-1">
              {reasons.get(event.reason) ?? event.reason}
              {event.count > 1 ? (
                <span className="text-muted-foreground">
                  {" "}
                  {gt`${plural({ count: event.count }, { one: part`${{ count: event.count }} time`, other: part`${{ count: event.count }} times` })}`}
                </span>
              ) : null}
            </span>
            <time dateTime={event.lastAt} className="shrink-0 text-muted-foreground">
              {formatDayAwareTimestamp(event.lastAt, timestampFormat, undefined, undefined, m)}
            </time>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** The key calls are signed with: written here, never read back. */
function KeyField(props: {
  readonly environmentId: EnvironmentId;
  readonly called: CalledAutomation;
  readonly hook: AutomationHook;
  readonly checks: boolean;
  readonly onHook: (hook: AutomationHook) => void;
}) {
  const gt = useGT();
  const { called, hook } = props;
  const setHookKey = useAtomCommand(automationEnvironment.setHookKey, { reportFailure: false });
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const missing = use(Missing);
  const save = async (key: string | null) => {
    if (busy || key === "") return;
    setBusy(true);
    const result = await setHookKey({
      environmentId: props.environmentId,
      input: { id: called.id, key },
    });
    setBusy(false);
    if (result._tag !== "Success") {
      return setError(
        isRefusedGraph(squashAtomCommandFailure(result))
          ? gt`The automation that runs still checks calls with this key: apply your changes first.`
          : gt`The key was not saved. Try again.`,
      );
    }
    setTyped("");
    setError(null);
    props.onHook(result.value);
    if (key !== null) called.onKeySaved();
  };
  const said =
    error === null ? null : (
      <p role="alert" className="text-xs text-destructive-foreground">
        {error}
      </p>
    );
  if (!props.checks) {
    return !hook.hasKey ? null : (
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-3 text-sm">
          <span className="text-muted-foreground">{gt`A secret key is still saved.`}</span>
          <Button variant="outline" size="xs" disabled={busy} onClick={() => void save(null)}>
            {gt`Remove the key`}
          </Button>
        </div>
        {said}
      </div>
    );
  }
  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        void save(typed.trim());
      }}
    >
      <label className="flex flex-col gap-1.5">
        <span className="text-sm text-muted-foreground">{gt`Secret key`}</span>
        <Input
          type="password"
          autoComplete="off"
          maxLength={1000}
          value={typed}
          placeholder={hook.hasKey ? "••••••••••••" : gt`Paste the key here`}
          onChange={(event) => setTyped(event.target.value)}
        />
      </label>
      {typed.trim() === "" ? null : (
        <Button type="submit" size="sm" className="self-start" disabled={busy}>
          {gt`Save the key`}
        </Button>
      )}
      {said ??
        (hook.hasKey ? (
          <p className="text-xs text-muted-foreground">
            {gt`The key is saved. Paste another one to replace it.`}
          </p>
        ) : missing.has("key") ? (
          <StillToFill name="key" />
        ) : (
          <p className="text-xs text-muted-foreground">
            {gt`Your service gives it where you enter the address. The automation cannot be turned on without it.`}
          </p>
        ))}
    </form>
  );
}

function Fact(props: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex justify-between gap-3 text-sm">
      <dt className="shrink-0 text-muted-foreground">{props.label}</dt>
      <dd className="min-w-0 text-right">{props.children}</dd>
    </div>
  );
}

/**
 * What to set for an automation that another service starts: the address to give it, a call to try
 * it with, and who can call. The address and the key are secrets: neither is written in the page.
 */
export function CallTriggerFields(props: {
  readonly environmentId: EnvironmentId;
  readonly called: CalledAutomation;
  readonly trigger: CallTrigger;
  readonly onChange: (trigger: CallTrigger) => void;
}) {
  const gt = useGT();
  const { environmentId, called, trigger } = props;
  const { id, mayWrite } = called;
  const readHook = useAtomCommand(automationEnvironment.hook, { reportFailure: false });
  const rotateHook = useAtomCommand(automationEnvironment.rotateHook, { reportFailure: false });
  const [hook, setHook] = useState<AutomationHook | "reading" | "failed">("reading");
  const [changed, setChanged] = useState<"yes" | "failed" | null>(null);
  const [changing, setChanging] = useState(false);
  const missing = use(Missing);
  const checks = trigger.verifySignature === true;
  const known = typeof hook === "string" ? null : hook;
  const [opened, setOpened] = useState<boolean | null>(null);
  // Publishing refused for want of a key opens the options: the field that settles it is there.
  const open = missing.has("key") && known?.hasKey === false ? true : (opened ?? false);
  const baseUrl = useEnvironmentHttpBaseUrl(environmentId);
  const machine =
    useEnvironmentPresentation(environmentId).presentation?.entry.target.label ?? gt`This computer`;
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: {
      target: "automation address",
      unavailableMessage: msg("Clipboard API is unavailable while copying the address."),
      failureMessage: msg("Failed to copy the address to the clipboard."),
    },
    onCopy: () => setCopyFailed(false),
    onError: () => setCopyFailed(true),
  });
  const [copyFailed, setCopyFailed] = useState(false);
  const askHook = useStableCallback(async () => {
    const result = await readHook({ environmentId, input: { id } });
    setHook(result._tag === "Success" ? result.value : "failed");
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- asks the server for a secret no cache may keep
  useEffect(() => {
    if (mayWrite) void askHook();
  }, [mayWrite, askHook]);

  const address = known === null || baseUrl === null ? null : new URL(known.path, baseUrl).href;
  const here = baseUrl !== null && isLocalLoopbackHost(new URL(baseUrl).hostname);
  const change = async () => {
    const confirmed = await (requestConfirmDialog(
      [
        gt`Change the address?`,
        gt`The old one stops working at once. Give the new one to every service that calls it.`,
      ].join("\n"),
      { variant: "destructive" },
    ) ?? Promise.resolve(false));
    if (!confirmed) return;
    setChanging(true);
    const result = await rotateHook({ environmentId, input: { id } });
    setChanging(false);
    if (result._tag !== "Success") return setChanged("failed");
    setHook(result.value);
    setChanged("yes");
  };

  return (
    <>
      <Section title={gt`Address to call`}>
        <p className="text-sm text-muted-foreground">
          {gt`Another service calls this address when something happens there, and the automation starts.`}
        </p>
        {!mayWrite ? (
          <p className="text-sm text-muted-foreground">
            {gt`This device cannot see the address: it can look at automations, not change them.`}
          </p>
        ) : hook === "failed" ? (
          <div role="alert" className="flex items-center gap-3 text-sm">
            <span className="flex-1 text-destructive-foreground">
              {gt`The address could not be read.`}
            </span>
            <Button
              variant="outline"
              size="xs"
              onClick={() => {
                setHook("reading");
                void askHook();
              }}
            >
              {gt`Try again`}
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-lg border bg-muted/50 px-3 py-1.5 font-mono text-xs">
              {address === null ? "…" : shownAddress(address)}
            </code>
            <Button
              variant="outline"
              size="sm"
              disabled={address === null}
              onClick={() => {
                if (address !== null) copyToClipboard(address, undefined);
              }}
            >
              {isCopied ? <CheckIcon /> : <CopyIcon />}
              {isCopied ? gt`Copied` : gt`Copy`}
            </Button>
          </div>
        )}
        {copyFailed ? (
          <p role="alert" className="text-xs text-destructive-foreground">
            {gt`The address was not copied: your browser refused it.`}
          </p>
        ) : null}
        {changed === null ? null : (
          <p role="status" className="text-xs text-muted-foreground">
            {changed === "yes"
              ? gt`The address has changed. Copy it and give it to your service.`
              : gt`The address could not be changed: the old one still works.`}
          </p>
        )}
      </Section>
      {mayWrite ? <TryCall environmentId={environmentId} called={called} /> : null}
      <CallsThatStartedNothing environmentId={environmentId} id={id} />
      <Section title={gt`Who can call it`}>
        <p className="text-sm text-muted-foreground">
          {here
            ? gt`Only ${{ machine }} itself, with this address.`
            : gt`Your devices only. An online service such as Stripe cannot reach it, unless you opened ${{ machine }} to the Internet yourself.`}
        </p>
      </Section>
      <Collapsible open={open} onOpenChange={setOpened}>
        <CollapsibleTrigger className="group flex w-full items-center gap-2 rounded-md text-left text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
          <ChevronDownIcon
            aria-hidden
            className="size-3.5 shrink-0 -rotate-90 transition-transform group-data-panel-open:rotate-0"
          />
          <span className="flex-1">{gt`Advanced options`}</span>
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="flex flex-col gap-4 pt-4">
            <div className="flex flex-col gap-1.5">
              <label className="flex items-center justify-between gap-3 text-sm">
                {gt`Check the signature of calls`}
                <Switch
                  checked={checks}
                  onCheckedChange={(verifySignature) =>
                    props.onChange({ ...trigger, verifySignature })
                  }
                />
              </label>
              <p className="text-xs text-muted-foreground">
                {gt`A call that your service did not sign with its secret key is refused. Works with GitHub, Stripe and the services that sign the same way.`}
              </p>
            </div>
            {known === null ? null : (
              <KeyField
                environmentId={environmentId}
                called={called}
                hook={known}
                checks={checks}
                onHook={setHook}
              />
            )}
            <label className="flex items-center justify-between gap-3 text-sm">
              {gt`Ignore a call received twice`}
              <Switch
                checked={trigger.ignoreDuplicates !== false}
                onCheckedChange={(ignoreDuplicates) =>
                  props.onChange({ ...trigger, ignoreDuplicates })
                }
              />
            </label>
            <dl className="flex flex-col gap-2">
              <Fact label={gt`Limit`}>{gt`60 calls a minute`}</Fact>
              <Fact label={gt`Runs on`}>{gt`${{ machine }}, which has to stay on`}</Fact>
            </dl>
            {known === null ? null : (
              <Button
                variant="outline"
                size="sm"
                className="self-start"
                disabled={changing}
                onClick={() => void change()}
              >
                {gt`Change the address`}
              </Button>
            )}
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </>
  );
}

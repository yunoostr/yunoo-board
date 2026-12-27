import { useAtomValue } from "@effect/atom-react";
import {
  AUTOMATION_TRIGGER_ID,
  AuthAccessWriteScope,
  AutomationGraphError,
  type AutomationCallWait,
  type AutomationHook,
  type AutomationId,
  type AutomationInternet,
  type AutomationInternetDoor,
  type AutomationTrigger,
  type EnvironmentId,
} from "@yunoo/contracts";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import { isWebhookKeyTooShort, WEBHOOK_KEY_MIN_LENGTH } from "@yunoo/shared/webhookKey";
import * as Schema from "effect/Schema";
import { msg, part, plural, useGT } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  HistoryIcon,
  PlayIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { type ReactNode, use, useEffect, useRef, useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { environmentCatalog } from "~/connection/catalog";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useClientSettings } from "~/hooks/useSettings";
import { useEnvironmentOutOfReach } from "~/hooks/useEnvironmentDisconnectDelay";
import { useStableCallback } from "~/hooks/useStableCallback";
import { automationEnvironment } from "~/state/automations";
import { useEnvironmentHttpBaseUrl } from "~/state/environments";
import { useEnvironmentPresentation } from "~/state/presentation";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScopeDenied } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { formatShortTimestamp } from "~/timestampFormat";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import {
  callInfoName,
  callPaths,
  type AddressKnown,
  internetStanding,
  isKnownOpen,
  learnAddress,
  onlyItsComputerCalls,
  shownAddress,
} from "./automationCall.logic";
import { Missing, StillToFill } from "./automationFields";
import { exampleOf } from "./automationInfos";
import { WhoCanCall } from "./AutomationInternet";

type CallTrigger = Extract<AutomationTrigger, { readonly type: "webhook" }>;
type ReceivedCall = Extract<AutomationCallWait, { readonly kind: "received" }>;

/** The automation a call starts, as its editor knows it. */
export interface CalledAutomation {
  readonly id: AutomationId;
  /**
   * What a call does now besides showing: starts it, goes behind the starts it still has to make,
   * waits for it to be on again, or nothing.
   */
  readonly onCall: "starts" | "follows" | "waits" | "shows";
  /** Whether this device may change it, which reading its address asks too. */
  readonly mayWrite: boolean;
  /** Whether the version already applied checks signatures; null while none is started by calls. */
  readonly checksNow: boolean | null;
  /** The version already applied: applying another can close the address to the Internet. */
  readonly version: number | null;
  /** Who may call it, for a device that cannot read its address; absent from an older server. */
  readonly internet: AutomationInternet | undefined;
  /** Opens the history, where the calls that started nothing are too. */
  readonly onHistory: () => void;
  /** A key was saved: what was refused for want of one no longer is. */
  readonly onKeySaved: () => void;
}

const FIELDS_SHOWN = 6;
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
function useOutcomeText(onCall: CalledAutomation["onCall"]) {
  const gt = useGT();
  return ({ outcome, signature }: ReceivedCall) => {
    switch (outcome) {
      case "started":
        return gt`It started the automation.`;
      case "shown":
        return gt`It started nothing: the automation is not on.`;
      case "held":
        return onCall === "waits"
          ? gt`The automation is paused: this call waits with the others.`
          : gt`This call waits behind the others, and starts the automation in its turn.`;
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
          : gt`Refused: the history says why.`;
    }
  };
}

/** One call as it came: its first fields, what it did, and the way to keep it as the example. */
function CallCard(props: {
  readonly environmentId: EnvironmentId;
  readonly called: CalledAutomation;
  readonly received: ReceivedCall;
}) {
  const gt = useGT();
  const { environmentId, received } = props;
  const { id, onCall } = props.called;
  const { call, callId, signature } = received;
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const outcomeText = useOutcomeText(onCall);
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

/** One call waited for, two minutes at most: null until this screen asks. */
const useWait = (environmentId: EnvironmentId, id: AutomationId, listening: boolean) =>
  useEnvironmentQuery(
    listening ? automationEnvironment.waitForCall({ environmentId, input: { id } }) : null,
  );
type Wait = ReturnType<typeof useWait>;

/** That it listens, then shows what came. */
function Listening(props: {
  readonly environmentId: EnvironmentId;
  readonly called: CalledAutomation;
  readonly wait: Wait;
  readonly onStop: () => void;
}) {
  const gt = useGT();
  const { environmentId, called, wait } = props;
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
          called={called}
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
  readonly wait: Wait;
  readonly listening: boolean;
  readonly onListen: (listening: boolean) => void;
}) {
  const gt = useGT();
  const { called, listening } = props;
  return (
    <Section title={gt`Try it`}>
      <p className="text-sm text-muted-foreground">
        {called.onCall === "starts"
          ? gt`Make your service call: what it sends shows here. The automation is on, so the call starts it too.`
          : called.onCall === "follows"
            ? gt`Make your service call: what it sends shows here. The automation still has starts waiting, so the call waits behind them.`
            : called.onCall === "waits"
              ? gt`Make your service call: what it sends shows here. The automation is paused, so the call waits with the others.`
              : gt`Make your service call: what it sends shows here, and starts nothing.`}
      </p>
      {listening ? (
        <Listening
          environmentId={props.environmentId}
          called={called}
          wait={props.wait}
          onStop={() => props.onListen(false)}
        />
      ) : (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => props.onListen(true)}
        >
          <PlayIcon />
          {gt`Wait for a call`}
        </Button>
      )}
    </Section>
  );
}

/** The key calls are signed with: written here, never read back. */
function KeyField(props: {
  readonly environmentId: EnvironmentId;
  readonly called: Pick<CalledAutomation, "id" | "onKeySaved">;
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
    if (key !== null && isWebhookKeyTooShort(key)) {
      return setError(
        gt`This key is too short: it needs at least ${{ count: WEBHOOK_KEY_MIN_LENGTH }} characters, not counting “whsec_”. Make a longer one in your service.`,
      );
    }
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

/** The key alone, for a change that starts checking calls: it is needed before the change runs. */
export function CallKey(props: {
  readonly environmentId: EnvironmentId;
  readonly id: AutomationId;
  readonly onSaved: () => void;
}) {
  const gt = useGT();
  const { environmentId, id } = props;
  const readHook = useAtomCommand(automationEnvironment.hook, { reportFailure: false });
  const [hook, setHook] = useState<AutomationHook | "reading" | "failed">("reading");
  const askHook = useStableCallback(async () => {
    const result = await readHook({ environmentId, input: { id } });
    setHook(result._tag === "Success" ? result.value : "failed");
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- reads from the server whether a key is saved
  useEffect(() => void askHook(), [askHook]);
  if (hook === "reading") return null;
  if (hook === "failed") {
    return (
      <div role="alert" className="flex items-center gap-3 text-sm">
        <span className="flex-1 text-destructive-foreground">{gt`The key could not be read.`}</span>
        <Button variant="outline" size="xs" onClick={() => void askHook()}>
          {gt`Try again`}
        </Button>
      </div>
    );
  }
  return (
    <KeyField
      environmentId={environmentId}
      called={{ id, onKeySaved: props.onSaved }}
      hook={hook}
      checks
      onHook={setHook}
    />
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
  const read = useAtomCommand(automationEnvironment.read, { reportFailure: false });
  const [hook, setHook] = useState<AutomationHook | "reading" | "failed">("reading");
  const [changed, setChanged] = useState<"yes" | "no" | "unknown" | null>(null);
  const [changing, setChanging] = useState(false);
  const missing = use(Missing);
  const checks = trigger.verifySignature === true;
  const hookRead = typeof hook === "string" ? null : hook;
  const [opened, setOpened] = useState<boolean | null>(null);
  // Publishing refused for want of a key opens the options: the field that settles it is there.
  const open = missing.has("key") && hookRead?.hasKey === false ? true : (opened ?? false);
  const baseUrl = useEnvironmentHttpBaseUrl(environmentId);
  const { presentation } = useEnvironmentPresentation(environmentId);
  const target = presentation?.entry.target;
  const machine = target?.label ?? gt`This computer`;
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
  /** The address before a change whose answer never came: the next one read says if it changed. */
  const [doubted, setDoubted] = useState<string | null>(null);
  // Only a server that can open the address says whether it did.
  const doorSays = useEnvironmentQuery(
    (hookRead?.internet ?? called.internet) === undefined
      ? null
      : automationEnvironment.internetDoor({ environmentId, input: {} }),
  );
  // What the editor was loaded with is only for the first look: what is learned since replaces it.
  const [learned, setLearned] = useState<AddressKnown>({
    internet: called.internet,
    list: null,
    doubt: null,
  });
  const isLost = useEnvironmentOutOfReach(
    environmentId,
    presentation?.connection.phase ?? "connected",
  );
  const listed = learnAddress(id, learned, { kind: "listed", door: doorSays.data });
  const known = isLost ? learnAddress(id, listed, { kind: "lost" }) : listed;
  if (known !== learned) setLearned(known);
  const learnAnswer = (
    internet: AutomationInternet | undefined,
    since: AutomationInternetDoor | null,
  ) => setLearned((now) => learnAddress(id, now, { kind: "answered", internet, since }));
  const takeHook = (next: AutomationHook, since: AutomationInternetDoor | null) => {
    setHook(next);
    learnAnswer(next.internet, since);
  };
  const askHook = useStableCallback(async (before: string | null = doubted) => {
    const result = await readHook({ environmentId, input: { id } });
    if (result._tag !== "Success") {
      setLearned((now) => learnAddress(id, now, { kind: "unanswered" }));
      // What was read before still stands, unless a change of address put it in doubt.
      setHook((now) => (typeof now === "string" ? "failed" : now));
      return null;
    }
    takeHook(result.value, known.list);
    if (before !== null) {
      setDoubted(null);
      setChanged(result.value.path === before ? "no" : "yes");
    }
    return result.value;
  });
  /** Reads who may call it. A device that may not see the address asks for the automation. */
  const askInternet = useStableCallback(async () => {
    if (mayWrite) return (await askHook())?.internet ?? null;
    const result = await read({ environmentId, input: { id } });
    if (result._tag !== "Success") {
      setLearned((now) => learnAddress(id, now, { kind: "unanswered" }));
      return null;
    }
    learnAnswer(result.value.internet, known.list);
    return result.value.internet ?? null;
  });
  const [listening, setListening] = useState(false);
  const wait = useWait(environmentId, id, listening);
  const mayOpen = !useEnvironmentScopeDenied(environmentId, AuthAccessWriteScope) && mayWrite;
  const door = doorSays.error === null ? doorSays.data : null;
  const standing = internetStanding({
    known,
    door,
    showsUnsigned: called.onCall === "shows" && !checks,
    takesCalls:
      called.onCall !== "shows" ||
      (listening && wait.error === null && wait.data?.kind === "waiting"),
  });
  // Again once another version runs, which may close it, and on each new connection.
  const connections = useAtomValue(environmentCatalog.sessionGenerationAtom(environmentId));
  const moment = `${called.version} ${connections}`;
  const askedAt = useRef<string | null>(null);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- asks the server for a secret no cache may keep
  useEffect(() => {
    if (isLost) askedAt.current = null;
    if (isLost || askedAt.current === moment) return;
    askedAt.current = moment;
    void askInternet();
  }, [askInternet, isLost, moment]);

  const base = standing === "open" ? (door?.origin ?? null) : baseUrl;
  const address = hookRead === null || base === null ? null : new URL(hookRead.path, base).href;
  const here = onlyItsComputerCalls({
    baseUrl,
    target: target?._tag,
    config: presentation?.serverConfig ?? null,
  });
  const change = async (before: string) => {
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
    if (result._tag === "Success") {
      takeHook(result.value, known.list);
      setChanged("yes");
    } else {
      setHook("reading");
      setDoubted(before);
      setChanged("unknown");
      await askHook(before);
    }
    setChanging(false);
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
        {!mayWrite || !isKnownOpen(known) ? null : (
          <p className="text-xs text-muted-foreground">
            {standing === "open"
              ? gt`This is its address on the Internet: give it to your service.`
              : gt`This one is for your devices. Its address on the Internet shows here while it can be reached.`}
          </p>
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
              : changed === "no"
                ? gt`The address could not be changed: the old one still works.`
                : gt`No answer came, so the address may have changed. Read it again before you use it.`}
          </p>
        )}
      </Section>
      {mayWrite ? (
        <TryCall
          environmentId={environmentId}
          called={called}
          wait={wait}
          listening={listening}
          onListen={setListening}
        />
      ) : null}
      <Button variant="outline" size="sm" className="self-start" onClick={called.onHistory}>
        <HistoryIcon />
        {gt`See the history`}
      </Button>
      <Section title={gt`Who can call it`}>
        {known.internet === undefined || standing === null ? (
          <p className="text-sm text-muted-foreground">
            {here
              ? gt`Only ${{ machine }} itself, unless you opened it to others yourself.`
              : gt`Any device that can reach ${{ machine }} and knows this address. An online service such as Stripe can only if ${{ machine }} is open to the Internet.`}
          </p>
        ) : (
          <WhoCanCall
            environmentId={environmentId}
            id={id}
            machine={machine}
            internet={known.internet}
            standing={standing}
            door={door}
            isSigned={called.checksNow ?? checks}
            signsLater={called.checksNow === false && checks}
            mayOpen={mayOpen}
            onHook={(next) => takeHook(next, known.list)}
            onDoubt={askInternet}
          />
        )}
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
              {called.checksNow === null || called.checksNow === checks ? null : (
                <p role="status" className="text-xs text-muted-foreground">
                  {checks
                    ? gt`Until you apply your changes, calls are not checked.`
                    : gt`Until you apply your changes, calls are still checked.`}
                </p>
              )}
            </div>
            {hookRead === null ? null : (
              <KeyField
                environmentId={environmentId}
                called={called}
                hook={hookRead}
                checks={checks}
                onHook={(next) => takeHook(next, known.list)}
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
            {hookRead === null ? null : (
              <Button
                variant="outline"
                size="sm"
                className="self-start"
                disabled={changing}
                onClick={() => void change(hookRead.path)}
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

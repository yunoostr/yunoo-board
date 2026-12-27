import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import {
  type Automation,
  type AutomationGraph,
  type AutomationHook,
  type AutomationId,
  type AutomationInternet,
  type AutomationInternetDoor,
  AutomationInternetError,
  type EnvironmentId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { TriangleAlertIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { automationEnvironment } from "~/state/automations";
import { useEnvironmentPresentation } from "~/state/presentation";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Spinner } from "../ui/spinner";
import { closesAddress, type internetStanding } from "./automationCall.logic";

const isInternetError = Schema.is(AutomationInternetError);

/** What keeps an address closed, and what the owner does about it. Only here is Tailscale named. */
function Problem(props: {
  readonly environmentId: EnvironmentId;
  readonly machine: string;
  readonly problem: string | undefined;
  readonly organization: string | undefined;
}) {
  const gt = useGT();
  const { machine } = props;
  const os = useEnvironmentPresentation(props.environmentId).presentation?.serverConfig?.environment
    .platform.os;
  const link = (href: string, label: string) => (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="self-start text-foreground underline underline-offset-2"
    >
      {label}
    </a>
  );
  const said = ((): readonly [text: string, more?: ReactNode] => {
    switch (props.problem) {
      case "tailscaleMissing":
        return [
          gt`Yunoo opens the address with Tailscale, which ${{ machine }} does not have. Install it there and sign in.`,
          link("https://tailscale.com/download", gt`Get Tailscale`),
        ];
      case "tailscaleStopped":
        return [
          gt`Tailscale is stopped or signed out on ${{ machine }}. Start it there and sign in.`,
        ];
      case "tailscaleTooOld":
        return [
          gt`Tailscale is too old on ${{ machine }}. Update it there, to version 1.102 or newer.`,
          link("https://tailscale.com/download", gt`Get Tailscale`),
        ];
      case "httpsOff":
        return [
          gt`Tailscale has no secure address for ${{ machine }}. In your Tailscale account, turn on MagicDNS and HTTPS certificates.`,
          link("https://login.tailscale.com/admin/dns", gt`Open these settings`),
        ];
      case "funnelNotAllowed":
        return [
          gt`Your Tailscale account does not let ${{ machine }} open an address to the Internet. Allow it there: Tailscale calls this Funnel.`,
          link("https://tailscale.com/kb/1223/funnel", gt`How to allow it`),
        ];
      case "notPermitted":
        return os === "linux"
          ? [
              gt`Tailscale does not take orders from Yunoo on ${{ machine }}. Run this there as an administrator, with the name of the account Yunoo runs under:`,
              <code key="command" className="rounded-md border bg-muted/50 px-2 py-1 text-xs">
                {"tailscale set --operator=NAME"}
              </code>,
            ]
          : [
              gt`Tailscale does not take orders from Yunoo on ${{ machine }}. Run Yunoo there under an administrator's account.`,
            ];
      case "portsTaken":
        return [
          gt`Tailscale already uses ports 8443 and 10000 of ${{ machine }} for something else. Free one of them there.`,
        ];
      case "portLost":
        return [
          gt`Something else on ${{ machine }} took the port of this address. Free it there. Or close every address open to the Internet, then open them again: they will change.`,
        ];
      case "alreadyPublic":
        return [
          gt`All of Yunoo on ${{ machine }} is already open to the Internet, through Tailscale. Close that first: here, only this address would be open.`,
        ];
      case "startsOnNoCall":
        return [
          gt`What Yunoo saved of this automation does not start on a call yet. Try again in a moment.`,
        ];
      case "blockedByPolicy":
        return [
          gt`${{ organization: props.organization ?? gt`Your organization` }} does not allow it on ${{ machine }}.`,
        ];
      default:
        return [gt`The address could not be opened to the Internet.`];
    }
  })();
  return (
    <div className="flex min-w-0 flex-col gap-2 text-sm">
      <p className="flex gap-2">
        <TriangleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-warning-foreground" />
        <span className="min-w-0 wrap-anywhere">{said[0]}</span>
      </p>
      {said[1]}
    </div>
  );
}

/** What opening the address makes public, all of it, before anything is. */
function OpenDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly id: AutomationId;
  readonly machine: string;
  /** Whether what runs checks signatures, or is about to when nothing runs yet. */
  readonly isSigned: boolean;
  /** Signatures are checked on the canvas, but not in what runs. */
  readonly signsLater: boolean;
  readonly onHook: (hook: AutomationHook) => void;
  /** No answer came: what the server has now is read again. Null when that fails too. */
  readonly onDoubt: () => Promise<AutomationInternet | null>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const setInternet = useAtomCommand(automationEnvironment.setHookInternet, {
    reportFailure: false,
  });
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<AutomationInternetError | "unanswered" | null>(null);
  // The server has the last word on what runs: it may have changed since this screen read it.
  const isSigned =
    props.isSigned && !(isInternetError(refused) && refused.problem === "needsSignature");
  const open = async () => {
    if (busy || (!isSigned && !agreed)) return;
    setBusy(true);
    const result = await setInternet({
      environmentId: props.environmentId,
      input: { id: props.id, isOpen: true, ...(isSigned ? {} : { allowsUnsigned: true }) },
    });
    if (result._tag === "Success") {
      props.onHook(result.value);
      return props.onClose();
    }
    const failure = squashAtomCommandFailure(result);
    // Open after all, or not known: the panel says which. Only when it is closed can one try again.
    if (!isInternetError(failure) && (await props.onDoubt())?.isOpen !== false) {
      return props.onClose();
    }
    setRefused(isInternetError(failure) ? failure : "unanswered");
    setBusy(false);
  };
  return (
    <Dialog open onOpenChange={(next) => !next && !busy && props.onClose()}>
      <DialogPopup className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>{gt`Open this address to the Internet?`}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-3 text-sm text-muted-foreground">
            <p>
              {isSigned
                ? gt`Any online service will be able to call it. It stays secret, and only calls signed by your service start the automation.`
                : gt`Any online service will be able to call it. It stays secret, but whoever learns it can start the automation: its calls are not signed.`}
            </p>
            <p>{gt`Only this address is opened, not the rest of Yunoo.`}</p>
            <p>
              {gt`The name of the machine becomes public: it is in the address, and in public lists of certificates.`}
            </p>
            <p>{gt`The address stays open with the changes you apply later, until you close it.`}</p>
            {isSigned ? null : (
              <div className="flex flex-col gap-2 rounded-lg border px-3 py-2.5 text-foreground">
                <p>
                  {props.signsLater
                    ? gt`Better: apply your changes first. They check the signature of calls, and what runs now does not.`
                    : gt`Better: check the signature of calls, in the advanced options, if your service signs them.`}
                </p>
                <label className="flex items-start gap-2">
                  <Checkbox
                    className="mt-0.5"
                    checked={agreed}
                    disabled={busy}
                    onCheckedChange={setAgreed}
                  />
                  {gt`I accept that calls without a signature start this automation`}
                </label>
              </div>
            )}
            {refused === null ? null : (
              <div role="alert" className="text-foreground">
                {refused === "unanswered" ? (
                  <p>{gt`No answer came, and the address is not open. Try again.`}</p>
                ) : refused.problem === "needsSignature" ? null : (
                  <Problem
                    environmentId={props.environmentId}
                    machine={props.machine}
                    problem={refused.problem}
                    organization={refused.organization}
                  />
                )}
              </div>
            )}
          </div>
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button variant="ghost" disabled={busy} onClick={props.onClose}>
            {gt`Cancel`}
          </Button>
          <Button disabled={busy || (!isSigned && !agreed)} onClick={() => void open()}>
            {busy ? <Spinner size="sm" /> : null}
            {gt`Open to the Internet`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** Who can call the address, how far the Internet is from it, and the way to open or close it. */
export function WhoCanCall(props: {
  readonly environmentId: EnvironmentId;
  readonly id: AutomationId;
  readonly machine: string;
  readonly internet: AutomationInternet;
  readonly standing: NonNullable<ReturnType<typeof internetStanding>>;
  readonly door: AutomationInternetDoor | null;
  readonly isSigned: boolean;
  readonly signsLater: boolean;
  /** Whether this device may let others in, which opening an address does. */
  readonly mayOpen: boolean;
  readonly onHook: (hook: AutomationHook) => void;
  readonly onDoubt: () => Promise<AutomationInternet | null>;
}) {
  const gt = useGT();
  const { door, environmentId, id, internet, machine, standing } = props;
  const setInternet = useAtomCommand(automationEnvironment.setHookInternet, {
    reportFailure: false,
  });
  const [asking, setAsking] = useState(false);
  const [closing, setClosing] = useState(false);
  const [notClosed, setNotClosed] = useState(false);
  const [checking, setChecking] = useState(false);
  const isInDoubt = standing === "lost" || standing === "unanswered";
  const isOpen = internet.isOpen && !isInDoubt;
  // Changed since, here or elsewhere, or no longer known: what was asked or said of it is past.
  if (asking && standing !== "devices") setAsking(false);
  if (notClosed && !isOpen) setNotClosed(false);
  const check = async () => {
    setChecking(true);
    await props.onDoubt();
    setChecking(false);
  };
  const close = async () => {
    const confirmed = await (requestConfirmDialog(
      [
        gt`Close this address to the Internet?`,
        gt`Online services can no longer call it. Your devices still can.`,
      ].join("\n"),
      { confirmLabel: gt`Close to the Internet` },
    ) ?? Promise.resolve(false));
    if (!confirmed) return;
    setClosing(true);
    setNotClosed(false);
    const result = await setInternet({ environmentId, input: { id, isOpen: false } });
    if (result._tag === "Success") props.onHook(result.value);
    else setNotClosed((await props.onDoubt())?.isOpen === true);
    setClosing(false);
  };
  const said = ((): ReactNode => {
    switch (standing) {
      case "lost":
        return gt`No connection to ${{ machine }}: whether this address is open to the Internet is not known.`;
      case "unanswered":
        return gt`No answer came: this address may be open to the Internet.`;
      case "devices":
        return gt`Your devices only. An online service such as Stripe needs the Internet.`;
      case "off":
        return gt`Open to the Internet once the automation is on. To get the address to give to your service before that, wait for a call above.`;
      case "unsigned":
        return gt`Calls from the Internet do not come in: this address only takes signed ones, and your changes no longer check the signature. Turn that on again in the advanced options.`;
      case "unknown":
        return gt`You opened it to the Internet. Whether it can be reached is not known for now.`;
      case "opening":
        return (
          <span className="flex items-center gap-2">
            <Spinner size="sm" tone="muted" />
            {gt`Opening to the Internet…`}
          </span>
        );
      case "open":
        return internet.allowsUnsigned
          ? gt`Open to the Internet. Whoever knows the address can start the automation: calls need no signature.`
          : gt`Open to the Internet. Only calls signed by your service start the automation.`;
      case "blocked":
        return gt`You opened it to the Internet, but it cannot be reached.`;
    }
  })();
  return (
    <>
      <div className="flex items-center gap-3 text-sm">
        <div role="status" className="min-w-0 flex-1 text-muted-foreground">
          {said}
        </div>
        {standing === "unanswered" ? (
          <Button variant="outline" size="sm" disabled={checking} onClick={() => void check()}>
            {checking ? <Spinner size="sm" /> : null}
            {gt`Check again`}
          </Button>
        ) : standing === "lost" || !props.mayOpen ? null : isOpen ? (
          <Button variant="outline" size="sm" disabled={closing} onClick={() => void close()}>
            {gt`Close to the Internet`}
          </Button>
        ) : (
          <Button variant="outline" size="sm" onClick={() => setAsking(true)}>
            {gt`Open to the Internet`}
          </Button>
        )}
      </div>
      {standing === "blocked" ? (
        <Problem
          environmentId={environmentId}
          machine={machine}
          problem={door?.problem}
          organization={door?.organization}
        />
      ) : null}
      {standing === "blocked" && door?.problem !== "blockedByPolicy" ? (
        <p className="text-xs text-muted-foreground">
          {gt`Yunoo tries again by itself every minute.`}
        </p>
      ) : null}
      {standing === "open" ? (
        <p className="text-xs text-muted-foreground">
          {gt`The first time, it can take ten minutes before online services find it.`}
        </p>
      ) : null}
      {isOpen ? (
        <p className="text-xs text-muted-foreground">
          {gt`${{ machine }} receives nothing while it sleeps or is off. For calls at any time, use a machine that stays on, such as a VPS.`}
        </p>
      ) : null}
      {notClosed ? (
        <p role="alert" className="text-xs text-destructive-foreground">
          {gt`It could not be closed: it is still open to the Internet. Try again.`}
        </p>
      ) : null}
      {props.mayOpen ? null : (
        <p className="text-xs text-muted-foreground">
          {gt`This device cannot open it to the Internet or close it: it may not manage access to Yunoo.`}
        </p>
      )}
      {asking ? (
        <OpenDialog
          environmentId={environmentId}
          id={id}
          machine={machine}
          isSigned={props.isSigned}
          signsLater={props.signsLater}
          onHook={props.onHook}
          onDoubt={props.onDoubt}
          onClose={() => setAsking(false)}
        />
      ) : null}
    </>
  );
}

/**
 * What applying `next` changes for its address on the Internet, in a sentence, or null. Read from
 * the server as it is asked: the address may have been opened from another window since. When it
 * does not answer, `known` stands. A bot's proposal also recalls what its owner agreed to.
 */
export function useInternetText(environmentId: EnvironmentId) {
  const gt = useGT();
  const read = useAtomCommand(automationEnvironment.read, { reportFailure: false });
  return async (
    {
      id,
      internet: known,
    }: Pick<Automation, "id"> & {
      readonly internet?: AutomationInternet | undefined;
    },
    next: AutomationGraph,
    isProposal = false,
  ): Promise<string | null> => {
    // Signed, nothing closes: there is no need to ask.
    if (next.trigger?.type === "webhook" && next.trigger.verifySignature === true) return null;
    const now = await read({ environmentId, input: { id } });
    const internet = now._tag === "Success" ? now.value.internet : known;
    switch (closesAddress(internet, next.trigger)) {
      case "unsigned":
        return gt`Its address closes to the Internet, because calls are no longer signed: online services can no longer call it. You can open it again afterwards.`;
      case "noCall":
        return gt`Its address closes to the Internet, because a call no longer starts it: online services can no longer call it.`;
      case null:
        return isProposal && internet?.isOpen === true
          ? gt`Its address is open to the Internet, and you accepted calls without a signature: whoever knows it will start this new version.`
          : null;
    }
  };
}

import { botsConnections, type BotsConnection } from "@yunoo/client-runtime/state/botProtection";
import type { BotProtectionState, EnvironmentId } from "@yunoo/contracts";
import * as Option from "effect/Option";
import { Link } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import {
  CheckIcon,
  DownloadIcon,
  HourglassIcon,
  KeyRoundIcon,
  MessagesSquareIcon,
  ShieldCheckIcon,
  ShieldIcon,
  ShieldOffIcon,
  TerminalIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import { botProtectionEnvironment } from "~/state/botProtection";
import { useEnvironment } from "~/state/environments";
import { usePreparedConnection } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { isLocalConnection } from "../settings/providerSignInRouting";
import { Button } from "../ui/button";
import { Dialog, DialogAction, DialogClose, DialogPopup } from "../ui/dialog";
import { Spinner } from "../ui/spinner";
import { isProtected, protectView, type SetupFailure, viewKey } from "./protection.logic";
import { SignInStep } from "./SignInStep";
import {
  CommandLine,
  ConnectionIcon,
  ConnectionRows,
  ConnectName,
  CopyButton,
  notHeld,
  Row,
  Rows,
  Step,
  StepState,
  useList,
  useNames,
} from "./Step";

/** The name of the computer Yunoo runs on, when the person isn't in front of it; null when they are. */
export function useDistantComputer(environmentId: EnvironmentId): string | null {
  const isHere = isLocalConnection(Option.getOrNull(usePreparedConnection(environmentId)));
  const label = useEnvironment(environmentId)?.label;
  return isHere || label === undefined ? null : label;
}

function CloseButton(props: { readonly children: ReactNode }) {
  return (
    <DialogClose render={<Button className="w-full" size="xl" variant="ghost-muted" />}>
      {props.children}
    </DialogClose>
  );
}

/** A session opened before protection is replaced at its next turn, not what it had started. */
const atWork = (
  <T>
    A bot already at work moves to its hidden account at its next turn. What it started before keeps
    your account until it ends or you stop it.
  </T>
);

/** What protection changes, told before anything does. */
function Intro(props: {
  readonly environmentId: EnvironmentId;
  readonly state: BotProtectionState;
  readonly computer: string | null;
  readonly couldNotStart: boolean;
  readonly takesFocus: boolean;
  readonly onTurnOn: () => void;
}) {
  const { computer, state } = props;
  const { blocked, leftOut, setup, unread, unsignedTasks = [] } = state;
  const list = useList();
  const names = useNames();
  const agents = botsConnections(state).filter(({ bots }) => bots !== null);
  const byCommand = setup.turnOn === "command";
  const held = blocked.filter(({ reason }) => reason === "signIn").map(({ name }) => name);
  const agentless = blocked.filter(({ reason }) => reason === "agent").map(({ name }) => name);
  return (
    <Step
      takesFocus={props.takesFocus}
      icon={<ShieldIcon />}
      title={<T>Protect my apps</T>}
      text={
        computer === null ? (
          <T>
            Yunoo creates a hidden account for your bots on this computer. You never have to open
            it. They keep your projects, but only use the apps you give them, even in Full access.
          </T>
        ) : (
          <T>
            Yunoo creates a hidden account for your bots on <Var>{computer}</Var>. You never have to
            open it. They keep your projects, but only use the apps you give them, even in Full
            access.
          </T>
        )
      }
      actions={
        <>
          {byCommand ? (
            <CopyButton primary text={setup.command}>
              <T>Copy the command</T>
            </CopyButton>
          ) : (
            <DialogAction className="w-full" size="xl" onClick={props.onTurnOn}>
              <T>Protect my apps</T>
            </DialogAction>
          )}
          <CloseButton>
            <T context="put off to another time">Later</T>
          </CloseButton>
        </>
      }
    >
      <Rows>
        {held.length === 0 ? null : (
          <Row icon={<TriangleAlertIcon className="text-warning-foreground" />}>
            <T>
              Will not start: <Var>{names(held)}</Var>. Their provider holds an API key or an
              address of yours, in Settings, Providers.
            </T>
          </Row>
        )}
        {agentless.length === 0 ? null : (
          <Row icon={<TriangleAlertIcon className="text-warning-foreground" />}>
            <T>
              Will not start: <Var>{names(agentless)}</Var>. Protected bots only run on Claude and
              Codex.
            </T>
          </Row>
        )}
        {leftOut.length === 0 ? null : (
          <Row icon={<TriangleAlertIcon className="text-warning-foreground" />}>
            <T>
              Will start without some of their provider’s settings (
              <Var>{list([...new Set(leftOut.flatMap(({ settings }) => settings))])}</Var>):{" "}
              <Var>{names(leftOut.map(({ name }) => name))}</Var>.
            </T>
          </Row>
        )}
        {unread.length === 0 ? null : (
          <Row icon={<TriangleAlertIcon className="text-warning-foreground" />}>
            <T>
              Yunoo can’t read the file of <Var>{names(unread)}</Var>, so it can’t say whether they
              will start.
            </T>
          </Row>
        )}
        {unsignedTasks.length === 0 ? null : (
          <Row icon={<TriangleAlertIcon className="text-warning-foreground" />}>
            <T>
              Scheduled tasks that will still run under your account, though a bot may have written
              them:
            </T>
            <ul>
              {unsignedTasks.map(({ id, name }) => (
                <li key={id}>
                  <Link
                    to="/automations/$environmentId/$automationId"
                    params={{ environmentId: props.environmentId, automationId: id }}
                    className="underline underline-offset-2"
                  >
                    {name}
                  </Link>
                </li>
              ))}
            </ul>
          </Row>
        )}
        {byCommand ? (
          <Row icon={<TerminalIcon />}>
            {computer === null ? (
              <T>
                In a terminal on this computer, run this command: it asks for the computer’s
                password. This window then goes on by itself.
              </T>
            ) : (
              <T>
                In a terminal on <Var>{computer}</Var>, run this command: it asks for that
                computer’s password. This window then goes on by itself.
              </T>
            )}
            <div className="mt-2">
              <CommandLine command={setup.command} />
            </div>
          </Row>
        ) : (
          <Row icon={<KeyRoundIcon />}>
            {computer === null ? (
              <T>You type this computer’s password once, in its own window. Yunoo never sees it.</T>
            ) : (
              <T>
                Someone types <Var>{computer}</Var>’s password once, on its screen. Yunoo never sees
                it.
              </T>
            )}
          </Row>
        )}
        {agents.length === 0 ? null : (
          <Row icon={<ConnectionIcon id={agents[0]?.id ?? "claude"} />}>
            <T>
              You reconnect <Var>{list(agents.map(({ name }) => name))}</Var> for your bots. They
              all share that connection.
            </T>
          </Row>
        )}
        <Row icon={<ConnectionIcon id="gitHub" className="opacity-80" />}>
          <T>
            Your bots no longer use your SSH keys: you connect them to GitHub, with every repository
            of the account you choose.
          </T>
        </Row>
        <Row icon={<MessagesSquareIcon />}>
          <T>They share one account, so a bot can read the threads of the others.</T>
        </Row>
        <Row icon={<HourglassIcon />}>{atWork}</Row>
      </Rows>
      {props.couldNotStart ? (
        <p role="alert" className="mt-4 text-center text-sm text-warning-foreground">
          <T>Yunoo could not start. Nothing changed: try again.</T>
        </p>
      ) : null}
    </Step>
  );
}

const SETUP_STEPS = ["preparing", "password", "applying"] as const;

function Waiting(props: {
  readonly step: (typeof SETUP_STEPS)[number];
  readonly computer: string | null;
  readonly takesFocus: boolean;
}) {
  const { computer, step } = props;
  const now = SETUP_STEPS.indexOf(step);
  const names = {
    preparing: <T>Getting ready</T>,
    password:
      computer === null ? (
        <T>Type this computer’s password</T>
      ) : (
        <T>
          Type <Var>{computer}</Var>’s password
        </T>
      ),
    applying: <T>Protecting your apps</T>,
  };
  const icons = {
    preparing: <DownloadIcon />,
    password: <KeyRoundIcon />,
    applying: <ShieldIcon />,
  };
  return (
    <Step
      takesFocus={props.takesFocus}
      icon={<Spinner aria-hidden role={undefined} />}
      title={names[step]}
      text={
        step === "preparing" ? (
          <T>
            Yunoo gets Claude and Codex ready for your bots. The first download can take a few
            minutes. Nothing has changed yet.
          </T>
        ) : step === "applying" ? (
          <T>This goes on even if you close this window.</T>
        ) : computer === null ? (
          <T>Its window may have opened behind Yunoo.</T>
        ) : (
          <T>
            The window that asks for it is on <Var>{computer}</Var>’s screen.
          </T>
        )
      }
      actions={
        step === "applying" ? null : (
          <CloseButton>
            <T>Cancel</T>
          </CloseButton>
        )
      }
    >
      <Rows>
        {SETUP_STEPS.map((each, index) => (
          <Row
            key={each}
            icon={icons[each]}
            state={<StepState place={index < now ? "done" : index === now ? "now" : "next"} />}
          >
            {names[each]}
          </Row>
        ))}
      </Rows>
    </Step>
  );
}

function Failure(props: {
  readonly failure: SetupFailure;
  readonly takesFocus: boolean;
  readonly onTurnOn: () => void;
}) {
  const { failure } = props;
  return (
    <Step
      takesFocus={props.takesFocus}
      icon={<ShieldOffIcon className="text-warning-foreground" />}
      title={<T>Your apps are not protected</T>}
      text={
        failure.reason === "refused" ? (
          <T>
            The password was not given, so nothing changed: your bots work as before, and can still
            use all your apps in Full access.
          </T>
        ) : failure.reason === "notAllowed" ? (
          <T>
            The computer did not accept that password, or that account may not change it. Nothing
            changed: your bots work as before.
          </T>
        ) : failure.reason === "noAnswer" ? (
          <T>
            Nobody typed the password within ten minutes, so nothing changed: your bots work as
            before.
          </T>
        ) : failure.reason === "download" ? (
          <T>
            Claude and Codex could not be downloaded for your bots. Check the computer’s internet
            connection. Nothing changed: your bots work as before.
          </T>
        ) : failure.closeHome !== undefined ? (
          <T>
            Every account on the computer can open your home folder, so your bots could read your
            files there. Nothing changed. Close it with this command in a terminal there, then try
            again.
          </T>
        ) : (
          <T>The computer could not set protection up. Your bots work as before.</T>
        )
      }
      actions={
        <>
          <DialogAction className="w-full" size="xl" onClick={props.onTurnOn}>
            <T>Try again</T>
          </DialogAction>
          {failure.reason === "refused" ||
          failure.reason === "noAnswer" ||
          failure.detail === "" ? (
            <CloseButton>
              <T context="button, closes the dialog">Close</T>
            </CloseButton>
          ) : failure.closeHome !== undefined ? (
            <CopyButton text={failure.closeHome}>
              <T>Copy the command</T>
            </CopyButton>
          ) : (
            <CopyButton text={failure.detail}>
              <T>Copy the details for support</T>
            </CopyButton>
          )}
        </>
      }
    >
      {failure.closeHome === undefined ? null : <CommandLine command={failure.closeHome} />}
    </Step>
  );
}

function Protected(props: {
  readonly state: BotProtectionState;
  readonly missing: ReadonlyArray<BotsConnection>;
  readonly takesFocus: boolean;
  readonly onConnect: (id: BotsConnection["id"]) => void;
}) {
  const names = useNames();
  const { missing } = props;
  const agents = missing.filter(({ bots }) => bots !== null);
  const next = missing[0];
  const isHeld = isProtected(props.state);
  const rows = (
    <>
      {isHeld || next === undefined ? null : (
        <p className="mb-4 text-center text-sm text-balance text-warning-foreground">{notHeld}</p>
      )}
      <ConnectionRows connections={botsConnections(props.state)} />
      <p className="mt-4 text-center text-xs text-balance text-muted-foreground">{atWork}</p>
    </>
  );
  if (next === undefined && !isHeld) {
    return (
      <Step
        takesFocus={props.takesFocus}
        icon={<TriangleAlertIcon />}
        title={<T>Your apps are not protected</T>}
        text={notHeld}
        actions={
          <CloseButton>
            <T context="button, closes the dialog">Close</T>
          </CloseButton>
        }
      >
        {rows}
      </Step>
    );
  }
  if (next === undefined) {
    return (
      <Step
        isDone
        takesFocus={props.takesFocus}
        icon={<CheckIcon />}
        title={<T>Your apps are protected</T>}
        text={
          <T>
            From their next turn, your bots use your apps with what you give them, nothing more,
            except for what they started before.
          </T>
        }
        actions={
          <DialogClose render={<DialogAction className="w-full" size="xl" />}>
            <T context="closes a finished task">Done</T>
          </DialogClose>
        }
      >
        {rows}
      </Step>
    );
  }
  const stuck = [
    ...new Map(agents.flatMap(({ bots }) => bots ?? []).map((bot) => [bot.id, bot.name])).values(),
  ];
  return (
    <Step
      takesFocus={props.takesFocus}
      icon={isHeld ? <ShieldCheckIcon /> : <TriangleAlertIcon />}
      title={isHeld ? <T>Your apps are protected</T> : <T>Your apps are not protected</T>}
      text={
        agents.length > 1 ? (
          <T>
            <Var>{names(agents.map(({ name }) => name))}</Var> are missing. Until they are
            connected, these bots can’t work: <Var>{names(stuck)}</Var>.
          </T>
        ) : agents.length === 1 ? (
          <T>
            <Var>{names(agents.map(({ name }) => name))}</Var> is missing. Until it is connected,
            these bots can’t work: <Var>{names(stuck)}</Var>.
          </T>
        ) : (
          <T>GitHub is missing: your bots work, but can’t push their work until you connect it.</T>
        )
      }
      actions={
        <>
          <DialogAction className="w-full" size="xl" onClick={() => props.onConnect(next.id)}>
            <ConnectName name={next.name} isExpired={next.signIn === "expired"} />
          </DialogAction>
          <CloseButton>
            <T>
              Finish without <Var>{names(missing.map(({ name }) => name))}</Var>
            </T>
          </CloseButton>
        </>
      }
    >
      {rows}
    </Step>
  );
}

/**
 * Turns the bots' protection on, then connects what they need. Every screen comes from the server's
 * state: closed, reloaded or refused, it opens again on what is true and left to do.
 */
export function ProtectDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly state: BotProtectionState;
  /** The connection it opens on, rather than on what is left to do. */
  readonly connect?: BotsConnection["id"];
  readonly finalFocus: () => HTMLElement | null;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { environmentId, state } = props;
  const turnOn = useAtomCommand(botProtectionEnvironment.turnOn, { reportFailure: false });
  const cancel = useAtomCommand(botProtectionEnvironment.cancel, { reportFailure: false });
  const computer = useDistantComputer(environmentId);
  const [openedOn] = useState(state.isOn);
  const [seenFailure, setSeenFailure] = useState(state.setup.failure?.at ?? null);
  const [starting, setStarting] = useState(false);
  const [couldNotStart, setCouldNotStart] = useState(false);
  const [later, setLater] = useState<ReadonlyArray<BotsConnection["id"]>>([]);
  const [chosen, setChosen] = useState<BotsConnection["id"] | null>(props.connect ?? null);
  // The server's word takes over: its answer to the request may come before it.
  if (starting && (state.setup.step !== null || state.isOn)) setStarting(false);
  const view = protectView(state, { openedOn, seenFailure, starting, later, chosen });
  const connections = botsConnections(state);

  const start = async () => {
    setSeenFailure(state.setup.failure?.at ?? null);
    setCouldNotStart(false);
    setStarting(true);
    const result = await turnOn({ environmentId, input: {} });
    if (result._tag === "Success") return;
    setStarting(false);
    setCouldNotStart(true);
  };
  const close = () => {
    // Left before the password: nothing changed, and nothing goes on without the person.
    if (view.id === "waiting" && view.step !== "applying") {
      void cancel({ environmentId, input: {} });
    }
    props.onClose();
  };

  const key = viewKey(view);
  const [firstKey] = useState(key);
  const [hasMoved, setHasMoved] = useState(false);
  if (!hasMoved && key !== firstKey) setHasMoved(true);
  return (
    <Dialog
      open
      // The computer's own window is outside: coming back with a click must not give up.
      disablePointerDismissal
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup
        // One height for every step, so that nothing moves from one to the next.
        className="h-[min(50rem,calc(100dvh-3rem))] sm:h-[min(46rem,calc(100dvh-2rem))] sm:max-w-[33.75rem]"
        aria-label={gt`Protect my apps`}
        finalFocus={props.finalFocus}
      >
        {view.id === "intro" ? (
          <Intro
            key={key}
            environmentId={environmentId}
            state={state}
            computer={computer}
            couldNotStart={couldNotStart}
            takesFocus={hasMoved}
            onTurnOn={() => void start()}
          />
        ) : view.id === "waiting" ? (
          <Waiting key={key} step={view.step} computer={computer} takesFocus={hasMoved} />
        ) : view.id === "failure" ? (
          <Failure
            key={key}
            failure={view.failure}
            takesFocus={hasMoved}
            onTurnOn={() => void start()}
          />
        ) : view.id === "connect" ? (
          <SignInStep
            key={key}
            environmentId={environmentId}
            connection={view.connection}
            connections={connections}
            later={later}
            command={state.setup.command}
            takesFocus={hasMoved}
            onLater={() => {
              setLater([...later, view.connection.id]);
              setChosen(null);
            }}
          />
        ) : (
          <Protected
            key={key}
            state={state}
            missing={view.missing}
            takesFocus={hasMoved}
            onConnect={setChosen}
          />
        )}
      </DialogPopup>
    </Dialog>
  );
}

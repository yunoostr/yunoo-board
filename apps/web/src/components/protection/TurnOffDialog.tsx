import type { BotProtectionState, EnvironmentId } from "@yunoo/contracts";
import { T, Var } from "gt-react";
import { type ReactNode, useState } from "react";

import { botProtectionEnvironment } from "~/state/botProtection";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Spinner } from "../ui/spinner";
import { GitHubKeysLeft } from "./GitHubKeysLeft";
import { turnOffView } from "./protection.logic";
import { CommandLine, CopyButton, focusTitle } from "./Step";

/** Protection was off for the time of the try: a session opened then is replaced at its next turn. */
export const startedMeanwhile = (
  <T>
    A bot that began to work during the try goes back to its hidden account at its next turn. What
    it started before keeps your account until it ends or you stop it.
  </T>
);

function FailureText(props: { readonly state: BotProtectionState }) {
  const failure = props.state.setup.turnOff?.failure;
  switch (failure?.reason) {
    case "refused":
      return <T>The password was not given, so nothing changed: your apps are still protected.</T>;
    case "notAllowed":
      return (
        <T>
          The computer did not accept that password, or that account may not change it. Nothing
          changed: your apps are still protected.
        </T>
      );
    case "noAnswer":
      return (
        <T>
          Nobody typed the password within ten minutes, so nothing changed: your apps are still
          protected.
        </T>
      );
    default:
      return props.state.isOn ? (
        <T>
          The computer could not turn protection off, so it is still on. Your bots may have to be
          connected again.
        </T>
      ) : (
        <T>
          Your bots work under your account again, but the computer could not remove all of theirs.
          To finish, run this command in its terminal.
        </T>
      );
  }
}

/**
 * Turns the bots' protection off, once the person knows what that changes. As for turning it on,
 * what it shows comes from the server; the page closes it once protection is off, unless there is
 * more to say.
 */
export function TurnOffDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly state: BotProtectionState;
  /** See `useDistantComputer`. */
  readonly computer: string | null;
  /** The failure known when it opened: not news. */
  readonly seenFailure: string | null;
  readonly finalFocus: () => HTMLElement | null;
  readonly onClose: () => void;
}) {
  const { computer, environmentId, state } = props;
  const { setup } = state;
  const turnOff = useAtomCommand(botProtectionEnvironment.turnOff, { reportFailure: false });
  const cancel = useAtomCommand(botProtectionEnvironment.cancel, { reportFailure: false });
  const [seenFailure, setSeenFailure] = useState(props.seenFailure);
  const [starting, setStarting] = useState(false);
  const [couldNotStart, setCouldNotStart] = useState(false);
  const failedAt = setup.turnOff?.failure?.at ?? null;
  // The server's word takes over: its answer to the request may come before it.
  if (starting && ((setup.turnOff?.step ?? null) !== null || failedAt !== null)) setStarting(false);
  const view = turnOffView(state, { seenFailure, starting });
  const [firstView] = useState(view);
  const [hasMoved, setHasMoved] = useState(false);
  if (!hasMoved && view !== firstView) setHasMoved(true);

  const start = async () => {
    setSeenFailure(failedAt);
    setCouldNotStart(false);
    setStarting(true);
    const result = await turnOff({ environmentId, input: {} });
    if (result._tag === "Success") return;
    setStarting(false);
    setCouldNotStart(true);
  };
  const close = () => {
    // Left before the password: nothing changed, and nothing goes on without the person.
    if (view === "password") void cancel({ environmentId, input: {} });
    props.onClose();
  };

  const command = `${setup.command} --off`;
  const detail = setup.turnOff?.failure?.detail ?? "";
  const keysLeft = setup.turnOff?.gitHubKeysLeft ?? [];
  const gitHub =
    keysLeft.length === 0 ? null : (
      <p className="text-warning-foreground">
        <GitHubKeysLeft kinds={keysLeft} />
      </p>
    );
  const cancelButton = (
    <DialogClose render={<Button variant="ghost" />}>
      <T>Cancel</T>
    </DialogClose>
  );
  const closeButton = (
    <DialogClose render={<Button variant="ghost" />}>
      <T context="button, closes the dialog">Close</T>
    </DialogClose>
  );
  let title: ReactNode;
  let text: ReactNode;
  let more: ReactNode = null;
  let actions: ReactNode;
  if (view === "password" || view === "applying") {
    title = (
      <span className="flex items-center gap-2.5">
        <Spinner aria-hidden role={undefined} size="md" />
        {view === "applying" ? (
          <T>Turning protection off</T>
        ) : computer === null ? (
          <T>Type this computer’s password</T>
        ) : (
          <T>
            Type <Var>{computer}</Var>’s password
          </T>
        )}
      </span>
    );
    text =
      view === "applying" ? (
        <T>This goes on even if you close this window.</T>
      ) : computer === null ? (
        <T>Its window may have opened behind Yunoo.</T>
      ) : (
        <T>
          The window that asks for it is on <Var>{computer}</Var>’s screen.
        </T>
      );
    actions = view === "applying" ? closeButton : cancelButton;
  } else if (view === "failure") {
    title = state.isOn ? (
      <T>Your apps are still protected</T>
    ) : (
      <T>Protection is off, but not finished</T>
    );
    text = <FailureText state={state} />;
    more = (
      <>
        {!state.isOn ? (
          <CommandLine command={command} />
        ) : setup.turnOff?.failure?.reason === "failed" ? (
          <p>{startedMeanwhile}</p>
        ) : null}
        {gitHub}
        {setup.turnOff?.failure?.reason === "failed" && detail !== "" ? (
          <CopyButton size="sm" text={detail}>
            <T>Copy the details for support</T>
          </CopyButton>
        ) : null}
      </>
    );
    actions = (
      <>
        {closeButton}
        {!state.isOn ? null : setup.turnOn === "window" ? (
          <Button variant="destructive" onClick={() => void start()}>
            <T>Try again</T>
          </Button>
        ) : null}
      </>
    );
  } else if (view === "off") {
    title = <T>Protection is off</T>;
    text = <T>Your bots work under your account again.</T>;
    more = gitHub;
    actions = closeButton;
  } else {
    title = <T>Turn protection off?</T>;
    text =
      computer === null ? (
        <T>
          Your bots go back to your account on this computer. Those in Full access can use all your
          apps again.
        </T>
      ) : (
        <T>
          Your bots go back to your account on <Var>{computer}</Var>. Those in Full access can use
          all your apps again.
        </T>
      );
    more = (
      <>
        <p>
          <T>What they are doing now stops, and they lose their connection to GitHub.</T>
        </p>
        {view === "command" ? (
          <>
            <p>
              {computer === null ? (
                <T>
                  In a terminal on this computer, run this command: it asks for the computer’s
                  password. This window then closes by itself.
                </T>
              ) : (
                <T>
                  In a terminal on <Var>{computer}</Var>, run this command: it asks for that
                  computer’s password. This window then closes by itself.
                </T>
              )}
            </p>
            <CommandLine command={command} />
          </>
        ) : (
          <p>
            {computer === null ? (
              <T>You type this computer’s password once.</T>
            ) : (
              <T>
                Someone types <Var>{computer}</Var>’s password once, on its screen.
              </T>
            )}
          </p>
        )}
        {couldNotStart ? (
          <p role="alert" className="text-warning-foreground">
            <T>Yunoo could not start. Nothing changed: try again.</T>
          </p>
        ) : null}
      </>
    );
    actions = (
      <>
        {cancelButton}
        {view === "command" ? (
          <CopyButton primary size="default" text={command}>
            <T>Copy the command</T>
          </CopyButton>
        ) : (
          <Button variant="destructive" onClick={() => void start()}>
            <T context="protection, for every bot">Turn off</T>
          </Button>
        )}
      </>
    );
  }
  return (
    <Dialog
      open
      // The computer's own window is outside: coming back with a click must not give up.
      disablePointerDismissal
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup finalFocus={props.finalFocus}>
        <DialogHeader>
          <DialogTitle key={view} ref={hasMoved ? focusTitle : undefined} tabIndex={-1}>
            {title}
          </DialogTitle>
          <DialogDescription>{text}</DialogDescription>
        </DialogHeader>
        {more === null ? null : (
          <DialogPanel>
            <div className="flex flex-col items-start gap-3 text-sm text-muted-foreground">
              {more}
            </div>
          </DialogPanel>
        )}
        <DialogFooter variant="bare">{actions}</DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

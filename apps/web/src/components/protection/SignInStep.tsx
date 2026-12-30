import { type BotsConnection, isMissing } from "@yunoo/client-runtime/state/botProtection";
import type { EnvironmentId } from "@yunoo/contracts";
import { T, useGT, Var } from "gt-react";
import { ArrowUpRightIcon } from "lucide-react";
import { useState } from "react";

import { isWebUrl } from "~/browser/webUrl";
import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { ensureLocalApi } from "~/localApi";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { DialogAction } from "../ui/dialog";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { CommandLine, ConnectionIcon, ConnectionRows, ConnectName, CopyButton, Step } from "./Step";

const QUIETLY = { reportFailure: false, reportDefect: false };

function Problem(props: { readonly children: React.ReactNode }) {
  return (
    <p role="alert" className="mt-4 text-center text-sm text-warning-foreground">
      {props.children}
    </p>
  );
}

/**
 * Signs the bots in to one service, on its own page: what the person types there never comes here.
 * The sign-in goes on in the server, so closing the window or reloading the page finds it again.
 */
export function SignInStep(props: {
  readonly environmentId: EnvironmentId;
  readonly connection: BotsConnection;
  readonly connections: ReadonlyArray<BotsConnection>;
  readonly later: ReadonlyArray<BotsConnection["id"]>;
  /** The command that installs an agent the bots don't have. */
  readonly command: string;
  readonly takesFocus: boolean;
  readonly onLater: () => void;
}) {
  const gt = useGT();
  const { connection, environmentId } = props;
  const { id, instanceId, name } = connection;
  const query = useEnvironmentQuery(
    serverEnvironment.providerAuthState({ environmentId, input: { instanceId } }),
  );
  const start = useAtomCommand(serverEnvironment.startProviderAuth, QUIETLY);
  const complete = useAtomCommand(serverEnvironment.completeProviderAuth, QUIETLY);
  const cancel = useAtomCommand(serverEnvironment.cancelProviderAuth, QUIETLY);
  const [isSending, setIsSending] = useState(false);
  const [problem, setProblem] = useState<"start" | "code" | "open" | null>(null);
  /** The sign-in whose page was opened from here. */
  const [openedFlow, setOpenedFlow] = useState<string | null>(null);
  const [code, setCode] = useState("");
  // For as long as this screen is there: signing in again first takes the expired one away.
  const [isExpired, setIsExpired] = useState(false);
  if (!isExpired && connection.signIn === "expired") setIsExpired(true);
  const auth = query.data;
  const flowId = auth?.flowId ?? null;
  const interaction = auth?.phase === "waiting" ? auth.interaction : null;
  const page =
    interaction?.type === "browser" || interaction?.type === "deviceCode" ? interaction : null;
  const isOpened = flowId !== null && openedFlow === flowId;
  const wantsCode = page?.type === "browser" && page.acceptsCallback === true;
  const isBusy =
    isSending ||
    connection.signIn === "checking" ||
    auth?.phase === "starting" ||
    auth?.phase === "verifying" ||
    (auth?.phase === "waiting" && page === null);

  const run = async (what: "start" | "code", command: () => Promise<{ readonly _tag: string }>) => {
    setIsSending(true);
    setProblem(null);
    const { _tag } = await command();
    setIsSending(false);
    if (_tag !== "Success") setProblem(what);
    return _tag === "Success";
  };
  const connect = () =>
    void run("start", () =>
      start({ environmentId, input: { instanceId, callbackMode: "client" } }),
    );
  const open = async () => {
    if (page === null || !isWebUrl(page.url)) return setProblem("open");
    setProblem(null);
    if (page.type === "deviceCode") {
      // Written in the click itself. It stays on screen, to type when this fails.
      void writeTextToClipboard(page.userCode).catch(() => {});
    }
    try {
      await ensureLocalApi().shell.openExternal(page.url);
      setOpenedFlow(flowId);
    } catch {
      setProblem("open");
    }
  };
  const later = () => {
    if (flowId !== null && (page !== null || isBusy)) {
      void cancel({ environmentId, input: { instanceId, flowId } });
    }
    props.onLater();
  };
  const sendCode = () => {
    if (flowId === null || code.trim() === "") return;
    void run("code", () =>
      complete({ environmentId, input: { instanceId, flowId, callbackUrl: code.trim() } }),
    ).then((sent) => {
      if (sent) setCode("");
    });
  };

  const laterButton = (
    <Button className="w-full" size="xl" variant="ghost-muted" onClick={later}>
      <T context="put off to another time">Later</T>
    </Button>
  );
  const openAgain = (
    <Button className="w-full" size="xl" variant="ghost-muted" onClick={() => void open()}>
      <T context="open the sign-in page again">Open the page again</T>
    </Button>
  );
  const title = isExpired ? (
    <T>
      Reconnect <Var>{name}</Var> for your bots
    </T>
  ) : (
    <T>
      Connect <Var>{name}</Var> for your bots
    </T>
  );
  const icon = <ConnectionIcon id={id} />;

  if (connection.signIn === "absent") {
    return (
      <Step
        takesFocus={props.takesFocus}
        icon={icon}
        title={
          <T>
            Your bots don’t have <Var>{name}</Var> yet
          </T>
        }
        text={
          <T>
            Run this command in a terminal on the computer where Yunoo runs: it installs{" "}
            <Var>{name}</Var> for them. This window then goes on by itself.
          </T>
        }
        actions={
          <>
            <CopyButton primary text={props.command}>
              <T>Copy the command</T>
            </CopyButton>
            {laterButton}
          </>
        }
      >
        <CommandLine command={props.command} />
      </Step>
    );
  }

  const failed = auth?.phase === "failed" && !isBusy;
  return (
    <Step
      takesFocus={props.takesFocus}
      icon={icon}
      title={title}
      text={
        page === null || page.type === "browser" ? (
          id === "gitHub" ? (
            <T>
              To push their work, your bots need their own access to GitHub. You allow it once, in
              your browser. It opens every repository of the account you choose.
            </T>
          ) : (
            <T>
              Your bots now work under a hidden account: they need their own connection to{" "}
              <Var>{name}</Var>. They all share it.
            </T>
          )
        ) : (
          <T>
            Type this code on <Var>{name}</Var>’s page, then give your agreement.
          </T>
        )
      }
      actions={
        page === null ? (
          <>
            <DialogAction
              className="w-full"
              size="xl"
              aria-disabled={isBusy}
              onClick={isBusy ? undefined : connect}
            >
              {isBusy ? <Spinner aria-hidden role={undefined} /> : null}
              <ConnectName name={name} isExpired={isExpired} />
            </DialogAction>
            {laterButton}
          </>
        ) : !isOpened ? (
          <>
            <DialogAction className="w-full" size="xl" onClick={() => void open()}>
              {page.type === "deviceCode" ? (
                <T>
                  Copy the code and open <Var>{name}</Var>
                </T>
              ) : (
                <T context="open its sign-in page">
                  Open <Var>{name}</Var>
                </T>
              )}
              <ArrowUpRightIcon aria-hidden />
            </DialogAction>
            {laterButton}
          </>
        ) : wantsCode ? (
          <>
            <DialogAction
              className="w-full"
              size="xl"
              disabled={isBusy || code.trim() === ""}
              onClick={sendCode}
            >
              {isBusy ? <Spinner aria-hidden role={undefined} /> : null}
              <T context="send the code">Confirm</T>
            </DialogAction>
            {openAgain}
          </>
        ) : (
          <>
            <p
              role="status"
              className="flex h-11 items-center justify-center gap-2.5 text-sm text-muted-foreground sm:h-10"
            >
              <Spinner aria-hidden role={undefined} size="md" />
              <T>Finish in your browser</T>
            </p>
            {openAgain}
          </>
        )
      }
    >
      {page?.type === "deviceCode" ? (
        <p className="mb-6 text-center font-mono text-2xl font-semibold tracking-widest select-all">
          {page.userCode}
        </p>
      ) : null}
      {wantsCode && isOpened ? (
        <form
          className="mb-6"
          onSubmit={(event) => {
            event.preventDefault();
            sendCode();
          }}
        >
          <label className="grid gap-1.5 text-sm">
            <T>
              Paste the code <Var>{name}</Var> gives you
            </T>
            <Input
              type="password"
              autoComplete="off"
              maxLength={16_384}
              value={code}
              disabled={isBusy}
              onChange={(event) => setCode(event.target.value)}
            />
          </label>
        </form>
      ) : null}
      <ConnectionRows connections={props.connections} current={id} later={props.later} />
      <p role="status" className="sr-only">
        {isBusy ? gt`One moment…` : null}
      </p>
      {problem === "open" ? (
        <Problem>
          <T>
            <Var>{name}</Var>’s page did not open. Try again.
          </T>
        </Problem>
      ) : problem === "code" ? (
        <Problem>
          <T>The code did not reach Yunoo. Try again.</T>
        </Problem>
      ) : problem === "start" || failed || (auth === null && query.error !== null) ? (
        <>
          <Problem>
            {id === "gitHub" ? (
              <T>
                GitHub could not be connected. The computer where Yunoo runs needs GitHub CLI 2.106
                or newer, installed for all its accounts.
              </T>
            ) : (
              <T>
                <Var>{name}</Var> could not be connected. Try again.
              </T>
            )}
          </Problem>
          {failed && auth.message !== null ? (
            <CopyButton text={auth.message}>
              <T>Copy the details for support</T>
            </CopyButton>
          ) : null}
        </>
      ) : connection.signIn === "expired" && isMissing(connection) && page === null ? (
        <Problem>
          <T>
            The bots’ connection to <Var>{name}</Var> expired.
          </T>
        </Problem>
      ) : null}
    </Step>
  );
}

import { botsBeyondTheirApps } from "@yunoo/client-runtime/state/botProtection";
import type { AppAccount, Bot, EnvironmentId } from "@yunoo/contracts";
import { T, Var } from "gt-react";
import { type ReactNode, useRef, useState } from "react";

import { useBotProtection } from "~/state/botProtection";
import { useAppsShown } from "../atelier/apps/useAtelierApps";
import { Button } from "../ui/button";
import { ProtectDialog } from "./ProtectDialog";
import { isProtected, missingAgents } from "./protection.logic";
import { useNames } from "./Step";

/** False until what this notice says is known, so a page can wait for it and not move after. */
export function useAppProtectionLoaded(environmentId: EnvironmentId | null): boolean {
  const shown = useAppsShown(environmentId);
  return useBotProtection(shown ? environmentId : null).settled;
}

/**
 * On an app's page: that a bot in full access goes beyond what it is given here, and the way to
 * protect the apps; once they are, only the agent whose missing sign-in stops bots.
 */
export function AppProtectionNotice(props: {
  readonly environmentId: EnvironmentId;
  readonly accounts: ReadonlyArray<AppAccount>;
  readonly bots: ReadonlyArray<Bot>;
}) {
  const { accounts, bots, environmentId } = props;
  const names = useNames();
  const { state } = useBotProtection(useAppsShown(environmentId) ? environmentId : null);
  const [isOpen, setIsOpen] = useState(false);
  const [wasOpened, setWasOpened] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const end = useRef<HTMLParagraphElement>(null);
  if (state === null || accounts.length === 0) return null;

  const beyond = botsBeyondTheirApps(accounts, bots).map(({ name }) => name);
  const missing = missingAgents(state);
  let text: ReactNode = null;
  let action: ReactNode = null;
  // First where protection is on but doesn't hold: it must not pass for the apps being kept.
  if (!isProtected(state) && beyond.length > 0) {
    text =
      beyond.length === 1 ? (
        <T>
          <Var>{beyond[0]}</Var> works in Full access: it can use all your apps, beyond what you
          give it here.
        </T>
      ) : (
        <T>
          <Var>{names(beyond)}</Var> work in Full access: they can use all your apps, beyond what
          you give them here.
        </T>
      );
    action = state.setup.turnOn === "none" ? null : <T>Protect my apps</T>;
  } else if (missing.length > 0) {
    text = (
      <T>
        Your bots’ connection to <Var>{names(missing.map(({ name }) => name))}</Var> is missing.
        These bots can’t work:{" "}
        <Var>
          {names([...new Set(missing.flatMap((each) => each.bots ?? []).map((bot) => bot.name))])}
        </Var>
        .
      </T>
    );
    action = <T context="a sign-in">Connect</T>;
  }
  return (
    <>
      {text === null ? null : (
        <div className="flex basis-full flex-wrap items-center gap-x-5 gap-y-3 text-sm">
          <p className="min-w-0 flex-1 basis-64 text-warning-foreground [overflow-wrap:anywhere]">
            {text}
            {action === null ? (
              <span className="block text-muted-foreground">
                <T>Yunoo can’t protect your apps on this computer yet.</T>
              </span>
            ) : null}
          </p>
          {action === null ? null : (
            <Button
              ref={button}
              onClick={() => {
                setIsOpen(true);
                setWasOpened(true);
              }}
            >
              {action}
            </Button>
          )}
        </div>
      )}
      {wasOpened && isProtected(state) && text === null ? (
        // Where focus comes back to, once the button is gone.
        <p ref={end} tabIndex={-1} className="sr-only">
          <T>Your apps are protected</T>
        </p>
      ) : null}
      {isOpen ? (
        <ProtectDialog
          environmentId={environmentId}
          state={state}
          finalFocus={() => button.current ?? end.current}
          onClose={() => setIsOpen(false)}
        />
      ) : null}
    </>
  );
}

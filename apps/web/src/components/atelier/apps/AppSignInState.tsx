import type { AppAccount, AppSignIn, EnvironmentId } from "@yunoo/contracts";
import { useNavigate } from "@tanstack/react-router";
import { appAccountName, appAccountOrder } from "@yunoo/shared/appAccountName";
import { T, useGT, Var } from "gt-react";
import { ArrowUpRightIcon, MoreHorizontalIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "../../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../../ui/menu";
import { Spinner } from "../../ui/spinner";
import { useAppAccountText } from "./appAccountText";
import { useAppEntryPoints } from "./appEntryPoints";
import type { AtelierApp } from "./atelierApps.logic";

/** The sign-in of a new account of an app, or the one that signs `replaces` in again. */
export function useSignInOf(app: string, replaces?: string): AppSignIn | undefined {
  const { connections } = useAppEntryPoints();
  return connections?.signIns.find((each) => each.app === app && each.replaces === replaces);
}

export const isUnderWay = (signIn: AppSignIn | undefined): signIn is AppSignIn =>
  signIn?.state === "waiting" || signIn?.state === "unanswered";

/** While the person is in their browser. */
export function SignInWait(props: { readonly signIn: AppSignIn }) {
  const { connections } = useAppEntryPoints();
  const { signIn } = props;
  return (
    <div className="flex flex-wrap items-center gap-1 text-sm">
      <span role="status" className="me-2 flex items-center gap-2.5 text-muted-foreground">
        <Spinner aria-hidden role={undefined} size="md" />
        {signIn.state === "waiting" ? (
          <T>Finish in your browser</T>
        ) : (
          <T>Checking with Composio whether you finished</T>
        )}
      </span>
      {signIn.state === "waiting" ? (
        <Button size="sm" variant="ghost" onClick={() => connections?.reopen(signIn)}>
          <T context="open the sign-in page again">Reopen</T>
        </Button>
      ) : null}
      <Button size="sm" variant="ghost-muted" onClick={() => connections?.cancel(signIn)}>
        <T>Cancel</T>
      </Button>
    </div>
  );
}

/** How the last sign-in ended, when the page does not already show it. */
export function SignInNote(props: {
  readonly app: Pick<AtelierApp, "slug" | "name" | "needsOwnApp">;
  readonly replaces?: string;
}) {
  const { app, replaces } = props;
  const { connections } = useAppEntryPoints();
  const signIn = useSignInOf(app.slug, replaces);
  const canceled = connections?.cancelNote(app.slug, replaces);
  let text: ReactNode = null;
  if (app.needsOwnApp && connections !== null) {
    if (signIn?.state === "waiting") {
      return (
        <CodesNote onChange={() => connections.correct(app, signIn)}>
          <T>
            If <Var>{app.name}</Var> shows an error instead of asking for your agreement, the Client
            ID or the return address is probably wrong.
          </T>
        </CodesNote>
      );
    }
    if (signIn?.state === "failed") {
      return (
        <CodesNote
          onChange={() =>
            connections.setUp(app, {
              changing: true,
              ...(replaces === undefined ? {} : { replaces }),
            })
          }
        >
          <T>
            Composio could not connect <Var>{app.name}</Var>. If you gave your agreement, the Client
            secret is probably wrong: copy that one again.
          </T>
        </CodesNote>
      );
    }
  }
  if (canceled === "failed" && isUnderWay(signIn)) {
    text = <T>The sign-in could not be canceled. Try again.</T>;
  } else if (canceled === "unconfirmed" && signIn === undefined) {
    text =
      replaces === undefined ? (
        <T>
          Canceled, but Composio did not answer: if you finish in your browser anyway, the account
          will be connected, and no bot will have it.
        </T>
      ) : (
        <T>
          Canceled, but Composio did not answer: if you finish in your browser anyway, the account
          will be connected again.
        </T>
      );
  } else if (signIn?.state === "unfinished") {
    text = <T>The sign-in was not finished. You can start again.</T>;
  } else if (signIn?.state === "failed") {
    text = (
      <T>
        Composio could not connect <Var>{app.name}</Var>. You can start again.
      </T>
    );
  }
  if (text === null) return null;
  return (
    <p role="status" className="text-sm text-muted-foreground">
      {text}
    </p>
  );
}

/** What to look at in the person's own app, and the way to its codes. */
function CodesNote(props: { readonly children: ReactNode; readonly onChange: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
      <p role="status" className="min-w-0 flex-1 basis-60">
        {props.children}
      </p>
      <Button size="sm" variant="outline" onClick={props.onChange}>
        <T>Change the codes</T>
      </Button>
    </div>
  );
}

/** Whether Yunoo can add an account to this app from here. */
export function useCanConnect(app: AtelierApp): boolean {
  const { connections } = useAppEntryPoints();
  return connections !== null && app.yunoo === null && !app.noSignIn;
}

export function ConnectButton(props: { readonly app: AtelierApp }) {
  const { connections } = useAppEntryPoints();
  const { app } = props;
  return (
    <Button
      disabled={connections?.isStarting(app.slug) === true}
      onClick={() => (app.needsOwnApp ? connections?.setUp(app) : connections?.signIn(app))}
    >
      <T>
        Connect <Var>{app.name}</Var>
      </T>
      {app.needsOwnApp ? null : <ArrowUpRightIcon aria-hidden />}
    </Button>
  );
}

export function AppMenu(props: {
  readonly environmentId: EnvironmentId;
  readonly app: AtelierApp;
  readonly accounts: ReadonlyArray<AppAccount>;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { connections } = useAppEntryPoints();
  const canConnect = useCanConnect(props.app);
  const accountText = useAppAccountText();
  const { app } = props;
  const accounts = props.accounts.toSorted(appAccountOrder);
  return (
    <Menu>
      <MenuTrigger render={<Button size="icon" variant="ghost" aria-label={gt`More`} />}>
        <MoreHorizontalIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        {canConnect && accounts.length > 0 ? (
          <MenuItem onClick={() => connections?.signIn(app)}>
            <T>Add an account</T>
          </MenuItem>
        ) : null}
        <MenuItem
          onClick={() =>
            void navigate({ to: "/settings/composio", search: { machine: props.environmentId } })
          }
        >
          <T>Composio settings</T>
        </MenuItem>
        {connections === null || accounts.length === 0 ? null : <MenuSeparator />}
        {connections === null
          ? null
          : accounts.map((account) => (
              <MenuItem
                key={account.id}
                variant="destructive"
                onClick={() => connections.disconnect(app, account)}
              >
                {accounts.length === 1
                  ? gt`Disconnect…`
                  : gt`Disconnect ${{ name: accountText(appAccountName(account.id, accounts) ?? account) ?? app.name }}…`}
              </MenuItem>
            ))}
      </MenuPopup>
    </Menu>
  );
}

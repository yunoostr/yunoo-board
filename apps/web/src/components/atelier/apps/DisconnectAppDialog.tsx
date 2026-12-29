import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import type { AppAccount, AppAccountBot, EnvironmentId } from "@yunoo/contracts";
import { appAccountName } from "@yunoo/shared/appAccountName";
import { part, plural, T, useGT, useLocale, Var } from "gt-react";
import { useState } from "react";

import { appEnvironment } from "~/state/apps";
import { useBotsOf } from "~/state/bots";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../../ui/alert-dialog";
import { Button } from "../../ui/button";
import { useAppAccountText } from "./appAccountText";
import { isConnectionError, useConnectionErrorText } from "./connectionErrorText";

/** Names every bot that loses the account; the server refuses when it knows another one. */
export function DisconnectAppDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly name: string;
  /** It goes through the person's own app, whose codes Composio has. */
  readonly ownApp: boolean;
  readonly account: AppAccount;
  /** The accounts of its app as they stand now, to tell it apart. */
  readonly siblings: ReadonlyArray<AppAccount>;
  readonly onChanged: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const errorText = useConnectionErrorText();
  const disconnect = useAtomCommand(appEnvironment.disconnect, { reportFailure: false });
  const known = useBotsOf(props.environmentId).bots;
  const { account, name } = props;
  const ownApp = useEnvironmentQuery(
    props.ownApp
      ? appEnvironment.ownApp({ environmentId: props.environmentId, input: { app: account.app } })
      : null,
  );
  // Counted among them even once it is gone from the list: its name still tells it apart.
  const others = props.siblings.filter((each) => each.id !== account.id);
  const accountName = appAccountName(account.id, [...others, account]);
  const accountText = useAppAccountText()(accountName ?? account);
  const [bots, setBots] = useState<ReadonlyArray<AppAccountBot>>(account.bots);
  // The server's word when it asks again: the page may not have known, or not have had an answer.
  const [codesAsked, setCodesAsked] = useState(false);
  const codesGo = codesAsked || (!ownApp.isPending && ownApp.data?.codesGoWith === account.id);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const names = new Intl.ListFormat(locale, { type: "conjunction" }).format(
    bots.map(({ id }) => known.find((bot) => bot.id === id)?.name ?? id),
  );
  const confirm = async () => {
    setRunning(true);
    setNotice(null);
    const result = await disconnect({
      environmentId: props.environmentId,
      input: {
        accountId: account.id,
        confirmedBots: bots.map((bot) => bot.id),
        ...(codesGo ? { confirmedCodes: true } : {}),
      },
    });
    setRunning(false);
    props.onChanged();
    if (result._tag === "Failure") {
      const failure = squashAtomCommandFailure(result);
      setNotice(
        isConnectionError(failure) && failure.reason === "unavailable"
          ? gt`Composio does not answer, so nothing was taken away from your bots. Try again.`
          : errorText(result, name),
      );
    } else if (result.value._tag === "confirm") {
      setBots(result.value.bots);
      const isNew = result.value.codesGo === true && !codesGo;
      if (isNew) setCodesAsked(true);
      setNotice(
        isNew
          ? gt`The codes of your app go with this account too. Read again what you lose before confirming.`
          : gt`The bots that use this account have changed. Read them again before confirming.`,
      );
    } else {
      props.onClose();
    }
  };
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !running) props.onClose();
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {accountText === null ? (
              <T>
                Disconnect <Var>{name}</Var>?
              </T>
            ) : (
              <T>
                Disconnect <Var>{accountText}</Var> from <Var>{name}</Var>?
              </T>
            )}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {bots.length === 0
              ? gt`No bot uses this account.`
              : gt`${plural(
                  { count: bots.length },
                  {
                    one: part`${{ names }} loses access to this account.`,
                    other: part`${{ names }} lose access to this account.`,
                  },
                )}`}
          </AlertDialogDescription>
          <p className="text-sm text-muted-foreground">
            <T>
              Yunoo deletes the connection at Composio. <Var>{name}</Var> may still list Composio
              among the services you allowed: you can remove it there.
            </T>
          </p>
          {codesGo ? (
            <p className="text-sm text-muted-foreground">
              <T>
                With your last <Var>{name}</Var> account, the codes of your app are deleted from
                Composio too: you will have to paste them to connect again.
              </T>
            </p>
          ) : null}
          {notice === null ? null : (
            <p role="alert" className="text-sm text-destructive-foreground">
              {notice}
            </p>
          )}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" disabled={running} />}>
            <T>Cancel</T>
          </AlertDialogClose>
          <Button
            variant="destructive"
            // Nobody confirms before what goes with the account is said.
            disabled={running || ownApp.isPending}
            onClick={() => void confirm()}
          >
            <T>Disconnect</T>
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

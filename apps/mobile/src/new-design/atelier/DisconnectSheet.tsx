import type { AtelierApp } from "@yunoo/client-runtime/atelier/apps";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import type { AppAccount, AppAccountBot, Bot, EnvironmentId } from "@yunoo/contracts";
import { part, plural, useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { Button } from "../../components/ui/Button";
import { appEnvironment } from "../../state/apps";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { ND } from "../metrics";
import { NdSheet } from "../NdSheet";
import {
  isConnectionError,
  useAccountText,
  useConnectionErrorText,
  useNamesText,
} from "./appTexts";
import { Note } from "./AtelierParts";

/** Names every bot that loses the account; the server refuses when it knows another one. */
function DisconnectBody(props: {
  readonly environmentId: EnvironmentId;
  readonly app: AtelierApp;
  readonly account: AppAccount;
  readonly bots: ReadonlyArray<Bot>;
  readonly onChanged: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const names = useNamesText();
  const errorText = useConnectionErrorText();
  const disconnect = useAtomCommand(appEnvironment.disconnect, { reportFailure: false });
  const { account, app, environmentId } = props;
  const { name } = app;
  const ownApp = useEnvironmentQuery(
    app.needsOwnApp ? appEnvironment.ownApp({ environmentId, input: { app: account.app } }) : null,
  );
  const [losing, setLosing] = useState<ReadonlyArray<AppAccountBot>>(account.bots);
  // The server's word when it asks again: the page may not have known, or not have had an answer.
  const [codesAsked, setCodesAsked] = useState(false);
  const codesGo = codesAsked || (!ownApp.isPending && ownApp.data?.codesGoWith === account.id);
  const [isRunning, setIsRunning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const list = names.list(
    losing.map(({ id }) => props.bots.find((bot) => bot.id === id)?.name ?? id),
  );
  const send = async () => {
    setIsRunning(true);
    setNotice(null);
    const result = await disconnect({
      environmentId,
      input: {
        accountId: account.id,
        confirmedBots: losing.map((bot) => bot.id),
        ...(codesGo ? { confirmedCodes: true } : {}),
      },
    });
    setIsRunning(false);
    props.onChanged();
    if (result._tag === "Failure") {
      const failure = squashAtomCommandFailure(result);
      setNotice(
        isConnectionError(failure) && failure.reason === "unavailable"
          ? gt`Composio does not answer, so nothing was taken away from your bots. Try again.`
          : errorText(result, name),
      );
    } else if (result.value._tag === "confirm") {
      setLosing(result.value.bots);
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
    <>
      <Note tone="text">
        {losing.length === 0
          ? gt`No bot uses this account.`
          : gt`${plural(
              { count: losing.length },
              {
                one: part`${{ names: list }} loses access to this account.`,
                other: part`${{ names: list }} lose access to this account.`,
              },
            )}`}
      </Note>
      <Note>
        {gt`Yunoo deletes the connection at Composio. ${{ name }} may still list Composio among the services you allowed: you can remove it there.`}
      </Note>
      {codesGo ? (
        <Note>
          {gt`With your last ${{ name }} account, the codes of your app are deleted from Composio too: you will have to paste them to connect again.`}
        </Note>
      ) : null}
      {notice === null ? null : <Note tone="error">{notice}</Note>}
      <View style={{ paddingHorizontal: ND.bubbleGutter, paddingTop: 12 }}>
        <Button
          fullWidth
          tone="danger"
          label={gt`Disconnect`}
          loading={isRunning}
          // Nobody confirms before what goes with the account is said.
          disabled={ownApp.isPending}
          onPress={() => void send()}
        />
      </View>
    </>
  );
}

export function DisconnectSheet(props: {
  readonly environmentId: EnvironmentId;
  readonly app: AtelierApp;
  readonly open: boolean;
  /** The one to disconnect; null once the sheet has left the screen. */
  readonly account: AppAccount | null;
  /** The accounts of its app as they stand now, to tell it apart. */
  readonly siblings: ReadonlyArray<AppAccount>;
  readonly bots: ReadonlyArray<Bot>;
  readonly onChanged: () => void;
  readonly onClose: () => void;
  readonly onClosed: () => void;
}) {
  const gt = useGT();
  const accountText = useAccountText();
  const { account, app } = props;
  // Counted among them even once it is gone from the list: its name still tells it apart.
  const label =
    account === null
      ? null
      : accountText(account.id, [...props.siblings.filter(({ id }) => id !== account.id), account]);
  return (
    <NdSheet
      open={props.open}
      onClose={props.onClose}
      onClosed={props.onClosed}
      title={
        label === null
          ? gt`Disconnect ${{ name: app.name }}?`
          : gt`Disconnect ${{ account: label }} from ${{ name: app.name }}?`
      }
    >
      {account === null ? null : (
        <DisconnectBody
          key={account.id}
          environmentId={props.environmentId}
          app={app}
          account={account}
          bots={props.bots}
          onChanged={props.onChanged}
          onClose={props.onClose}
        />
      )}
    </NdSheet>
  );
}

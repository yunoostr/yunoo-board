import type { AtelierApp } from "@yunoo/client-runtime/atelier/apps";
import type { AppSignIn } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { Button } from "../../components/ui/Button";
import { PageFoot } from "../automations/PageFoot";
import { NdText } from "../NdText";
import { Note } from "./AtelierParts";
import { type AppConnections, isUnderWay } from "./useAppConnections";

/** While the person is in their browser. */
export function SignInFoot(props: {
  readonly connections: AppConnections;
  readonly signIn: AppSignIn;
}) {
  const gt = useGT();
  const { connections, signIn } = props;
  const isWaiting = signIn.state === "waiting";
  return (
    <PageFoot
      note={
        <View
          accessibilityLiveRegion="polite"
          className="flex-row items-center justify-center"
          style={{ gap: 10 }}
        >
          <AppActivityIndicator colorClassName="accent-nd-muted" />
          <NdText size="secondary" className="shrink text-nd-muted">
            {isWaiting
              ? gt`Finish in your browser`
              : gt`Checking with Composio whether you finished`}
          </NdText>
        </View>
      }
    >
      <View className="flex-1">
        <Button fullWidth label={gt`Cancel`} onPress={() => connections.cancel(signIn)} />
      </View>
      {isWaiting ? (
        <View className="flex-1">
          <Button
            fullWidth
            tone="contrast"
            label={gt({ context: "open the sign-in page again" })`Reopen`}
            onPress={() => connections.reopen(signIn)}
          />
        </View>
      ) : null}
    </PageFoot>
  );
}

/** How the last sign-in ended, when the page does not already show it. */
export function SignInNote(props: {
  readonly app: AtelierApp;
  readonly connections: AppConnections;
  /** The account it signs in again; a new one when left out. */
  readonly replaces?: string;
}) {
  const gt = useGT();
  const { app, connections, replaces } = props;
  const { name } = app;
  const signIn = connections.signInOf(replaces);
  const canceled = connections.cancelNote(replaces);
  const fromComputer = gt`Change the codes from a computer.`;
  if (canceled === "failed" && isUnderWay(signIn)) {
    return <Note>{gt`The sign-in could not be canceled. Try again.`}</Note>;
  }
  if (canceled === "unconfirmed" && signIn === undefined) {
    return (
      <Note>
        {replaces === undefined
          ? gt`Canceled, but Composio did not answer: if you finish in your browser anyway, the account will be connected, and no bot will have it.`
          : gt`Canceled, but Composio did not answer: if you finish in your browser anyway, the account will be connected again.`}
      </Note>
    );
  }
  switch (signIn?.state) {
    case "waiting":
      return app.needsOwnApp ? (
        <Note>
          {`${gt`If ${{ name }} shows an error instead of asking for your agreement, the Client ID or the return address is probably wrong.`} ${fromComputer}`}
        </Note>
      ) : null;
    case "unfinished":
      return <Note>{gt`The sign-in was not finished. You can start again.`}</Note>;
    case "failed":
      return (
        <Note>
          {app.needsOwnApp
            ? `${gt`Composio could not connect ${{ name }}. If you gave your agreement, the Client secret is probably wrong: copy that one again.`} ${fromComputer}`
            : gt`Composio could not connect ${{ name }}. You can start again.`}
        </Note>
      );
    default:
      return null;
  }
}

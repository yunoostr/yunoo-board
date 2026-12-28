import type { EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useRetryEnvironment } from "../connection/useRetryEnvironment";
import { useRetryFeedback } from "../connection/useRetryFeedback";
import { ReadOnlyComposerBar } from "./ReadOnlyComposerBar";

/** Where the composer stands while the thread's machine does not answer. */
export function EnvironmentOfflineComposerBar(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string | null;
  readonly contentMaxWidth: number | undefined;
  readonly bottomInset: number;
  /** The thread has not started: nothing can be written in it even once the machine answers. */
  readonly queued?: boolean;
}) {
  const gt = useGT();
  const retry = useRetryEnvironment();
  const feedback = useRetryFeedback();
  const label = props.label ?? gt`This environment`;
  return (
    <View
      className="self-center px-3 pt-1.5"
      style={{
        width: "100%",
        maxWidth: props.contentMaxWidth,
        paddingBottom: props.bottomInset + 6,
      }}
    >
      <ReadOnlyComposerBar>
        <Text accessible className="min-w-0 flex-1 py-1 text-sm text-foreground-secondary">
          {props.queued
            ? gt`${{ machine: label }} is offline.`
            : gt`${{ label }} is offline. You will be able to write when it answers.`}
        </Text>
        <Button
          label={gt`Retry`}
          loading={feedback.retrying}
          onPress={() => {
            feedback.start();
            void retry(props.environmentId);
          }}
        />
      </ReadOnlyComposerBar>
    </View>
  );
}

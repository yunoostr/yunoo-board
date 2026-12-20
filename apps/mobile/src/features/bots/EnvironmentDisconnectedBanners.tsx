import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@yunoo/contracts";
import { resolveEnvironmentMachineKind } from "@yunoo/contracts";
import { plural, part, useGT } from "gt-react-native";
import { View } from "react-native";

import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Button } from "../../components/ui/Button";
import { useEnvironmentScope } from "../../state/environment-scope";
import { serverEnvironment } from "../../state/server";
import { useDisconnectedEnvironments } from "../connection/useDisconnectedEnvironments";
import { useRetryEnvironment } from "../connection/useRetryEnvironment";
import { useRetryFeedback } from "../connection/useRetryFeedback";

const MAX_SEPARATE_BANNERS = 2;

function Banner(props: {
  readonly icon: React.ReactNode;
  readonly title: string;
  readonly detail: string;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  const feedback = useRetryFeedback();
  return (
    <View
      accessibilityRole="alert"
      className="flex-row items-center gap-3 rounded-2xl border border-warning-border bg-warning px-4 py-3"
    >
      {props.icon}
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-base font-yunoo-semibold text-foreground">{props.title}</Text>
        <Text className="text-sm text-foreground-muted">{props.detail}</Text>
      </View>
      <Button
        label={gt`Retry`}
        size="compact"
        loading={feedback.retrying}
        onPress={() => {
          feedback.start();
          props.onRetry();
        }}
      />
    </View>
  );
}

function MachineBanner(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  const { label } = props;
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(props.environmentId));
  return (
    <Banner
      icon={
        <EnvironmentMachineSymbol
          kind={resolveEnvironmentMachineKind(serverConfig)}
          size={22}
          tintColorClassName="accent-warning-foreground"
        />
      }
      title={gt`${{ label }} is disconnected`}
      detail={gt`Its bots keep their last state.`}
      onRetry={props.onRetry}
    />
  );
}

/** Under the environment choice: one banner for each machine that does not answer, to retry it. */
export function EnvironmentDisconnectedBanners() {
  const gt = useGT();
  const retry = useRetryEnvironment();
  const { environments, environmentId } = useEnvironmentScope();
  const disconnected = useDisconnectedEnvironments(
    environmentId === null
      ? environments
      : environments.filter((environment) => environment.environmentId === environmentId),
  );
  if (disconnected.length === 0) return null;

  const count = disconnected.length;
  return (
    <View className="gap-2 px-5 pb-3">
      {count > MAX_SEPARATE_BANNERS ? (
        <Banner
          icon={
            <SymbolView
              name="exclamationmark.triangle"
              size={22}
              tintColorClassName="accent-warning-foreground"
              type="monochrome"
            />
          }
          title={gt`${plural(
            { count },
            {
              one: part`${{ count }} environment is disconnected`,
              other: part`${{ count }} environments are disconnected`,
            },
          )}`}
          detail={gt`Their bots keep their last state.`}
          onRetry={() => {
            for (const environment of disconnected) void retry(environment.environmentId);
          }}
        />
      ) : (
        disconnected.map((environment) => (
          <MachineBanner
            key={environment.environmentId}
            environmentId={environment.environmentId}
            label={environment.label}
            onRetry={() => void retry(environment.environmentId)}
          />
        ))
      )}
    </View>
  );
}

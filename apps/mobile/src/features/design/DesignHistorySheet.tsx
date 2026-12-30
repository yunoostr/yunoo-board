import type { DesignVersion, EnvironmentId } from "@yunoo/contracts";
import { part, plural, useGT } from "gt-react-native";
import { View } from "react-native";

import { BotFace } from "../../components/BotFace";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { ND } from "../../new-design/metrics";
import { NdRow, NdRowIcon } from "../../new-design/NdRow";
import { NdSheet } from "../../new-design/NdSheet";
import { NdText } from "../../new-design/NdText";
import { useEnvironmentBots } from "../../state/bot-directory";
import { useMessageTimeFormatter } from "../threads/useMessageTimeFormatter";
import type { useDesignVersions } from "./useDesignVersions";

/** The versions of the design, newest first. Touching one shows it, and changes nothing. */
export function DesignHistorySheet(props: {
  readonly open: boolean;
  readonly environmentId: EnvironmentId;
  readonly history: ReturnType<typeof useDesignVersions>;
  readonly isAway: boolean;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { history, onClose } = props;
  const { versions, looking } = history;
  const note = history.listFailed
    ? gt`The history could not be read.`
    : versions?.length === 0
      ? gt`Nothing here yet. Each request to a bot and each series of changes by hand adds a version.`
      : versions === null && props.isAway
        ? gt`This machine does not answer. The history shows when it is back.`
        : null;
  return (
    <NdSheet
      open={props.open}
      onClose={onClose}
      title={gt({ context: "versions of a design" })`History`}
    >
      {note === null ? null : (
        <NdText
          size="secondary"
          className="text-nd-muted"
          style={{ paddingHorizontal: ND.gutter, paddingVertical: 8 }}
        >
          {note}
        </NdText>
      )}
      {history.listFailed ? (
        <NdRow icon="arrow.clockwise" title={gt`Try again`} onPress={history.retryList} />
      ) : null}
      {versions === null && note === null ? (
        <View className="items-center py-6">
          <AppActivityIndicator colorClassName="accent-nd-muted" />
        </View>
      ) : null}
      {versions?.map((version, index) => (
        <VersionRow
          key={version.id}
          version={version}
          environmentId={props.environmentId}
          isNow={index === 0}
          isShown={index === 0 ? looking === null : looking?.id === version.id}
          onPress={() => {
            history.lookAt(index === 0 ? null : version);
            onClose();
          }}
        />
      ))}
    </NdSheet>
  );
}

function VersionRow({
  version,
  environmentId,
  isNow,
  isShown,
  onPress,
}: {
  readonly version: DesignVersion;
  readonly environmentId: EnvironmentId;
  readonly isNow: boolean;
  readonly isShown: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const formatTime = useMessageTimeFormatter();
  const { by, kind, changes, sourceAt } = version;
  const bots = useEnvironmentBots(environmentId);
  const bot = by.type === "bot" ? bots.find(({ id }) => id === by.botId) : undefined;
  const author = by.type === "owner" ? null : (bot?.name ?? gt`A deleted bot`);
  const time = sourceAt === null ? "" : formatTime(sourceAt);
  const title =
    kind === "restored"
      ? gt`Version from ${{ time }} restored`
      : kind === "copied"
        ? gt`Copy of the version from ${{ time }}`
        : kind === "joined"
          ? gt`Pages of a thread added`
          : kind === "undone"
            ? gt`Changes of a bot undone`
            : kind === "earlier"
              ? gt`Earlier drawing`
              : (version.title ??
                (author === null ? gt`Changes by hand` : gt`Changes by ${{ author }}`));
  const detail = isNow
    ? title
    : (author ??
      (kind === "drawn"
        ? gt`${plural({ count: changes }, { one: part`${{ count: changes }} change`, other: part`${{ count: changes }} changes` })}`
        : undefined));
  return (
    <NdRow
      icon="person.crop.circle"
      leading={
        bot === undefined ? undefined : (
          <NdRowIcon>
            <BotFace
              environmentId={environmentId}
              bot={bot}
              mood="idle"
              size={ND.iconColumn}
              smallBadge
            />
          </NdRowIcon>
        )
      }
      title={isNow ? gt({ context: "the design as it is now" })`Now` : title}
      subtitle={detail}
      trailing={formatTime(version.endedAt)}
      selected={isShown}
      tall
      onPress={onPress}
    />
  );
}

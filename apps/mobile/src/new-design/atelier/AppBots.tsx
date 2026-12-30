import type { AtelierApp } from "@yunoo/client-runtime/atelier/apps";
import type { AppAccess, AppAccount, AppAccountBot, Bot, EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { ND } from "../metrics";
import { NdIcon } from "../NdIcon";
import { NdRow, NdSectionTitle } from "../NdRow";
import { NdSheet } from "../NdSheet";
import { useLevelText } from "./appTexts";
import { BotAccessRow, Note } from "./AtelierParts";
import type { useAppAccess } from "./useAppAccess";

type Access = ReturnType<typeof useAppAccess>;

/** What a bot may do on the account: read, also write, or nothing any more. */
function LevelSheet(props: {
  readonly open: boolean;
  /** Null once the bot has none any more. */
  readonly right: AppAccountBot | null;
  readonly name: string;
  readonly onChange: (access: AppAccess | "none") => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const levels = useLevelText();
  const { onChange, onClose, right } = props;
  const choose = (access: AppAccess | "none") => {
    if (access !== right?.access) onChange(access);
    onClose();
  };
  return (
    <NdSheet open={props.open} onClose={onClose} title={props.name}>
      {/* The right of a bot that cannot be read can only be taken away. */}
      {right === null || right.waiting === true
        ? null
        : (["read", "write"] as const).map((level) => (
            <NdRow
              key={level}
              title={levels[level].label}
              subtitle={levels[level].hint}
              selected={right.access === level}
              trailing={
                right.access === level ? (
                  <NdIcon
                    name="checkmark"
                    size={ND.smallIcon}
                    tintColorClassName="accent-nd-text"
                  />
                ) : undefined
              }
              onPress={() => choose(level)}
            />
          ))}
      <NdRow
        title={gt({ context: "take an app away from a bot" })`Remove`}
        onPress={() => choose("none")}
      />
    </NdSheet>
  );
}

/** Which bots have an account of the app, one switch each; touching a bot says what it may do. */
export function AppBots(props: {
  readonly environmentId: EnvironmentId;
  readonly app: AtelierApp;
  readonly account: AppAccount;
  readonly bots: ReadonlyArray<Bot>;
  readonly access: Access;
}) {
  const gt = useGT();
  const levels = useLevelText();
  // The bot stays while the sheet closes: it is drawn until it has left the screen.
  const [opened, setOpened] = useState<AppAccountBot["id"] | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const { access, account, bots, environmentId } = props;
  const rights = access.botsOf(account);
  const rightOf = (id: AppAccountBot["id"]) => rights.find((right) => right.id === id);
  const noteOf = (right: AppAccountBot) =>
    right.waiting === true
      ? gt`Its file cannot be read: no access until it is repaired`
      : levels[right.access].label;
  const change = (id: AppAccountBot["id"], level: AppAccess | "none") =>
    access.change(account.id, id, level);
  // A bot that cannot be read has no place in the owner's order, and comes last.
  const unknown = rights.filter(({ id }) => !bots.some((bot) => bot.id === id));
  return (
    <>
      <NdSectionTitle>{gt`Who can use it`}</NdSectionTitle>
      <Note>
        {gt`With Read, your bots search and read, and change nothing. With Read and write, they also create, change, send and delete. A bot that is not in full access still asks you before each write.`}
      </Note>
      {bots.map((bot) => {
        const right = rightOf(bot.id);
        return (
          <BotAccessRow
            key={bot.id}
            environmentId={environmentId}
            bot={bot}
            has={right !== undefined}
            {...(right === undefined
              ? {}
              : {
                  note: noteOf(right),
                  onPress: () => {
                    setOpened(bot.id);
                    setIsOpen(true);
                  },
                })}
            pending={access.isPending(account.id, bot.id)}
            onChange={(has) => change(bot.id, has ? "read" : "none")}
          />
        );
      })}
      {unknown.map((right) => (
        <NdRow
          key={right.id}
          leading={
            <View
              className="rounded-full border border-dashed border-nd-faint"
              style={{ width: ND.rowFace, height: ND.rowFace }}
            />
          }
          title={right.id}
          subtitle={noteOf(right)}
          trailing={
            <ThemedSwitch
              accessibilityLabel={right.id}
              value
              disabled={access.isPending(account.id, right.id)}
              onValueChange={() => change(right.id, "none")}
            />
          }
        />
      ))}
      {bots.length + unknown.length === 0 ? <Note>{gt`You have no bot yet.`}</Note> : null}
      {access.error === null ? null : <Note tone="error">{access.error}</Note>}
      <LevelSheet
        open={isOpen && opened !== null && rightOf(opened) !== undefined}
        right={opened === null ? null : (rightOf(opened) ?? null)}
        name={bots.find(({ id }) => id === opened)?.name ?? props.app.name}
        onChange={(level) => {
          if (opened !== null) change(opened, level);
        }}
        onClose={() => setIsOpen(false)}
      />
    </>
  );
}

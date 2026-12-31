import { useAtomValue } from "@effect/atom-react";
import { appCallAnswers, appCallCardMoved } from "@yunoo/client-runtime/state/app-call-answer";
import {
  appCallCard,
  type AppCallField,
  appCallIsolated,
  type AppCallPart,
  type AppCallText,
} from "@yunoo/client-runtime/state/app-call-approval";
import type {
  AppCallApproval,
  BotId,
  EnvironmentId,
  ProviderApprovalDecision,
} from "@yunoo/contracts";
import { msg, part, plural, T, useGT, useMessages } from "gt-react-native";
import { type ReactNode, useEffect, useState } from "react";
import { Pressable, View } from "react-native";

import { AppLogo } from "../../components/AppLogo";
import { BotFace } from "../../components/BotFace";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { cn } from "../../lib/cn";
import { shownBotsAtom } from "../../state/bots";

/** Text from outside, each piece kept to itself so none reorders the next. */
function Parts({
  parts,
  mono,
}: {
  readonly parts: ReadonlyArray<AppCallPart>;
  /** Whether the text around them is in the code font. */
  readonly mono: boolean;
}) {
  return parts.map((piece, index) =>
    piece.mark ? (
      // Tinted, in the font of the text around it: a second font inside wrapped lines makes
      // Android cut off the last ones.
      // oxlint-disable-next-line react/no-array-index-key -- parts never reorder and two may read alike
      <Text key={index} className={cn("bg-warning text-warning-foreground", mono && "font-mono")}>
        {appCallIsolated(` ${piece.text} `)}
      </Text>
    ) : (
      appCallIsolated(piece.text)
    ),
  );
}

function CallText({ text, name }: { readonly text: AppCallText; readonly name: string }) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const [open, setOpen] = useState(false);
  const cut = text.start !== null && !open;
  const mono = text.code || text.date !== null;
  return (
    <>
      {text.date === null ? null : (
        <Text className="text-base text-foreground">
          {new Intl.DateTimeFormat(locale, {
            dateStyle: "full",
            ...(text.date.time ? { timeStyle: "short" } : {}),
            timeZone: "UTC",
          }).format(text.date.at)}
        </Text>
      )}
      <Text
        className={cn(
          "leading-normal",
          text.date === null ? "text-base text-foreground" : "text-xs text-foreground-muted",
          mono && "font-mono text-xs",
        )}
      >
        <Parts parts={cut ? text.start : text.parts} mono={mono} />
        {cut ? " …" : null}
      </Text>
      {text.start === null ? null : (
        <View className="flex-row flex-wrap items-center gap-x-3">
          {cut ? (
            <Text className="shrink text-sm text-warning-foreground">
              {gt`${plural(
                { count: text.hidden },
                {
                  one: part`Text cut: ${{ hidden: text.hidden.toLocaleString(locale) }} more character.`,
                  other: part`Text cut: ${{ hidden: text.hidden.toLocaleString(locale) }} more characters.`,
                },
              )}`}
            </Text>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            accessibilityLabel={
              open ? gt`Show less of ${{ field: name }}` : gt`Show all of ${{ field: name }}`
            }
            onPress={() => {
              // The buttons under the text move with it.
              appCallCardMoved();
              setOpen(!open);
            }}
            className="min-h-11 justify-center active:opacity-60"
          >
            <Text className="font-yunoo-medium text-sm text-primary-text">
              {open ? <T>Show less</T> : <T>Show all</T>}
            </Text>
          </Pressable>
        </View>
      )}
    </>
  );
}

function Warning({ children }: { readonly children: ReactNode }) {
  return (
    <View className="flex-row items-start gap-2">
      <View className="pt-0.5">
        <SymbolView
          name="exclamationmark.triangle"
          size={16}
          tintColorClassName="accent-warning-foreground"
        />
      </View>
      <Text className="min-w-0 flex-1 text-sm text-warning-foreground">{children}</Text>
    </View>
  );
}

function Row({ field }: { readonly field: AppCallField }) {
  const m = useMessages();
  return (
    <View className="gap-0.5 border-t border-border py-2.5">
      <Text className="text-sm text-foreground-muted">{field.label}</Text>
      <CallText text={field.text} name={field.label} />
      {field.address && field.text.lookAlike ? (
        <Warning>
          {m(
            msg(
              "A letter in this address looks like another one: it may not be the right person. It is shown with its code.",
            ),
          )}
        </Warning>
      ) : null}
    </View>
  );
}

/**
 * A bot's call to an app, for the person to allow or refuse: who asks, with which account, and
 * everything that is sent. Its words are Yunoo's; what comes from the bot or the app is set apart
 * from them and cannot hide or pass for them.
 */
export function AppCallCard(props: {
  readonly appCall: AppCallApproval;
  readonly environmentId: EnvironmentId;
  /** Whether the answer was taken. */
  readonly onAnswer: (decision: ProviderApprovalDecision) => Promise<boolean>;
  /** Shown but not pressable: an answer on its way, or a person who may not answer. */
  readonly disabled: boolean;
  /** In place of the buttons, when an answer has nowhere to go. */
  readonly closed?: ReactNode;
  /** Why the buttons cannot be pressed. */
  readonly notice?: string | null;
  readonly error?: string | null;
}) {
  const { appCall, environmentId } = props;
  const [answerOnce] = useState(appCallAnswers);
  const [answered, setAnswered] = useState(false);
  const shown = JSON.stringify(appCall);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- tells every card on screen that this one came, left or shows something else, and moved them
  useEffect(() => {
    appCallCardMoved();
    return appCallCardMoved;
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- what is sent changes the card under the finger
  }, [shown]);
  const answer = async (decision: ProviderApprovalDecision) => {
    if (await answerOnce(() => props.onAnswer(decision))) setAnswered(true);
  };
  // Answered, it stays shut until the machine takes it away.
  const disabled = props.disabled || answered;
  const m = useMessages();
  const { bots } = useAtomValue(shownBotsAtom(environmentId));
  const card = appCallCard(appCall, m);
  const face = (id: BotId, size: number) => {
    // The bots may come after the card: its lines must not move under a finger.
    if (bots === null) return <View style={{ width: size, height: size }} />;
    const bot = bots.find((candidate) => candidate.id === id);
    return bot === undefined ? null : (
      <BotFace environmentId={environmentId} bot={bot} mood="idle" size={size} />
    );
  };
  return (
    <View className="overflow-hidden rounded-[20px] border border-border bg-screen px-4">
      <View className="flex-row items-start gap-3 pt-4 pb-3.5">
        <AppLogo app={appCall.app} environmentId={environmentId} />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text accessibilityRole="header" className="font-yunoo-bold text-lg leading-snug">
            {card.title}
          </Text>
          <Text className="text-sm text-foreground-muted">{card.where}</Text>
          {card.tool === null ? null : (
            <Text className="font-mono text-xs text-foreground-muted">{card.tool}</Text>
          )}
        </View>
        {face(appCall.bot.id, 32)}
      </View>
      {card.askers.length === 0 ? null : (
        <View className="mb-3.5 gap-2 rounded-xl bg-subtle px-3 py-2.5">
          {card.askers.map(({ id, said }) => (
            <View key={id} className="flex-row items-center gap-2.5">
              {face(id, 22)}
              <Text className="min-w-0 flex-1 text-sm">{said.join(" ")}</Text>
            </View>
          ))}
        </View>
      )}
      {card.warnings.map((warning) => (
        <View key={warning} className="mb-3.5">
          <Warning>{warning}</Warning>
        </View>
      ))}
      {card.tool === null || card.rows.length + card.texts.length === 0 ? null : (
        <Text className="border-t border-border py-2.5 text-sm text-foreground-muted">
          {m(msg("Sent to the app, in its own words"))}
        </Text>
      )}
      {card.rows.map((field, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- rows never reorder and two may share a label
        <Row key={index} field={field} />
      ))}
      {card.texts.map((field, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- texts never reorder and two may share a label
        <View key={index} className="gap-2 border-t border-border pt-2.5 pb-3.5">
          <Text className="text-sm text-foreground-muted">{field.label}</Text>
          {/* The rule beside it says where the text ends: a line of it is no line of the card. */}
          <View className="border-s-2 border-border ps-3">
            <CallText text={field.text} name={field.label} />
          </View>
        </View>
      ))}
      {card.more.length === 0 && card.empty.length === 0 ? null : (
        <View className="gap-2 border-t border-border py-3">
          {card.more.length === 0 ? null : (
            <Text className="text-sm text-foreground-muted">
              {m(msg("Also sent to the app, in its own words"))}
            </Text>
          )}
          {card.more.map((field, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- fields never reorder and two names may read alike
            <View key={index} className="gap-0.5">
              <Text className="font-mono text-xs text-foreground-muted">{field.label}</Text>
              <CallText text={field.text} name={field.label} />
            </View>
          ))}
          {card.empty.map((sentence) => (
            <Text key={sentence} className="text-sm text-foreground-muted">
              {sentence}
            </Text>
          ))}
        </View>
      )}
      <View className="gap-2.5 border-t border-border pt-3 pb-4">
        {props.closed === undefined ? (
          <>
            <Text className="text-sm text-foreground-muted">{card.once}</Text>
            <Button
              label={card.allow}
              tone="primary"
              disabled={disabled}
              onPress={() => void answer("accept")}
              fullWidth
            />
            <Button
              label={card.refuse}
              tone="secondary"
              disabled={disabled}
              onPress={() => void answer("decline")}
              fullWidth
            />
          </>
        ) : (
          <Text accessibilityLiveRegion="polite" className="text-sm text-foreground-muted">
            {props.closed}
          </Text>
        )}
        {props.notice ? (
          <Text
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            className="text-sm text-foreground-muted"
          >
            {props.notice}
          </Text>
        ) : null}
        {props.error ? (
          <Text
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            className="text-sm text-danger-foreground"
          >
            {props.error}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

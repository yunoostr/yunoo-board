import { appCallAnswers, appCallCardMoved } from "@yunoo/client-runtime/state/app-call-answer";
import {
  appCallCard,
  type AppCallField,
  appCallPlainText,
  type AppCallText,
} from "@yunoo/client-runtime/state/app-call-approval";
import type { AppCallApproval, ProviderApprovalDecision } from "@yunoo/contracts";
import { msg, part, plural } from "gt-i18n";
import { Fragment, type ReactNode, useEffect, useState } from "react";
import { ScrollView, ScrollViewContent, Text, View } from "nitro-ui-renderer";

import { useFormattingLocale, useMessages } from "../../i18n/messages.ts";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";

function CallText({ text }: { readonly text: AppCallText }) {
  const theme = useTheme();
  const m = useMessages();
  const locale = useFormattingLocale();
  const [open, setOpen] = useState(false);
  const cut = text.start !== null && !open;
  return (
    <View layout={{ gap: 2 }}>
      {text.date === null ? null : (
        <Text fontSize={16} lineHeight={23} color={theme.foreground}>
          {new Intl.DateTimeFormat(locale, {
            dateStyle: "full",
            ...(text.date.time ? { timeStyle: "short" } : {}),
            timeZone: "UTC",
          }).format(text.date.at)}
        </Text>
      )}
      <Text
        fontSize={text.date === null ? 16 : 13}
        lineHeight={text.date === null ? 23 : 18}
        color={text.date === null ? theme.foreground : theme.muted}
      >
        {`${appCallPlainText(cut ? text.start : text.parts)}${cut ? " …" : ""}`}
      </Text>
      {text.start === null ? null : (
        <>
          {cut ? (
            <Text fontSize={14} lineHeight={20} color={theme.warningForeground}>
              {m(
                msg`${plural({ count: text.hidden }, { one: part`Text cut: ${{ hidden: text.hidden.toLocaleString(locale) }} more character.`, other: part`Text cut: ${{ hidden: text.hidden.toLocaleString(locale) }} more characters.` })}`,
              )}
            </Text>
          ) : null}
          <Pressable
            onPress={() => {
              // The buttons under the text move with it.
              appCallCardMoved();
              setOpen(!open);
            }}
            layout={{ minHeight: 44, justifyContent: "center", alignSelf: "flex-start" }}
          >
            <Text fontSize={14} fontWeight="medium" color={theme.primaryText}>
              {open ? m(msg("Show less")) : m(msg("Show all"))}
            </Text>
          </Pressable>
        </>
      )}
    </View>
  );
}

function Warning({ children }: { readonly children: string }) {
  const theme = useTheme();
  return (
    <View layout={{ flexDirection: "row", gap: 8, alignItems: "flex-start" }}>
      <Icon name="exclamationmark.triangle" size={16} color={theme.warningForeground} />
      <Text fontSize={14} lineHeight={20} color={theme.warningForeground} layout={{ flex: 1 }}>
        {children}
      </Text>
    </View>
  );
}

function Note({ children }: { readonly children: string }) {
  const theme = useTheme();
  return (
    <Text fontSize={14} lineHeight={20} color={theme.muted}>
      {children}
    </Text>
  );
}

function Field(props: { readonly field: AppCallField; readonly ruled?: boolean }) {
  const theme = useTheme();
  const m = useMessages();
  const { field } = props;
  return (
    <View layout={{ gap: 3 }}>
      <Note>{field.label}</Note>
      {props.ruled ? (
        // The rule beside it says where the text ends: a line of it is no line of the card.
        <View layout={{ flexDirection: "row", gap: 12 }}>
          <View layout={{ width: 2, alignSelf: "stretch" }} style={{ background: theme.border }} />
          <View layout={{ flex: 1 }}>
            <CallText text={field.text} />
          </View>
        </View>
      ) : (
        <CallText text={field.text} />
      )}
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

/** apps/mobile's AppCallCard, without the faces, the logo and the tinted marks. */
export function AppCallCard(props: {
  readonly appCall: AppCallApproval;
  /** Whether the answer was taken. */
  readonly onAnswer: (decision: ProviderApprovalDecision) => Promise<boolean>;
  /** Shown but not pressable: an answer on its way, or a person who may not answer. */
  readonly disabled: boolean;
  /** In place of the buttons, when an answer has nowhere to go. */
  readonly closed: string | null;
  /** Why the buttons cannot be pressed. */
  readonly notice: string | null;
}) {
  const theme = useTheme();
  const m = useMessages();
  const card = appCallCard(props.appCall, m);
  const [answerOnce] = useState(appCallAnswers);
  const [answered, setAnswered] = useState(false);
  const shown = JSON.stringify(props.appCall);
  // Tells every card on screen that this one came, left or shows something else, and moved them.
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
  const line = <View layout={{ height: 1 }} style={{ background: theme.border }} />;
  const list = (fields: ReadonlyArray<AppCallField>, ruled: boolean): ReactNode =>
    fields.map((field, index) => (
      // oxlint-disable-next-line react/no-array-index-key -- fields never reorder and two may share a label
      <Fragment key={index}>
        {line}
        <Field field={field} ruled={ruled} />
      </Fragment>
    ));
  return (
    <View
      layout={{ gap: 12, padding: 16, borderWidth: 1 }}
      style={{ background: theme.screen, cornerRadius: 20, borderColor: theme.border }}
    >
      <ScrollView
        contentInsetAdjustmentBehavior="never"
        isNestedScrollingEnabled
        // The buttons stay under it, whatever is sent.
        layout={{ flex: undefined, maxHeight: 340 }}
      >
        <ScrollViewContent layout={{ gap: 10 }}>
          <View layout={{ gap: 2 }}>
            <Text fontSize={18} fontWeight="bold" lineHeight={24} color={theme.foreground}>
              {card.title}
            </Text>
            <Note>{card.where}</Note>
            {card.tool === null ? null : <Note>{card.tool}</Note>}
          </View>
          {card.askers.map(({ id, said }) => (
            <Text key={id} fontSize={14} lineHeight={20} color={theme.foreground}>
              {said.join(" ")}
            </Text>
          ))}
          {card.warnings.map((warning) => (
            <Warning key={warning}>{warning}</Warning>
          ))}
          {card.tool === null || card.rows.length + card.texts.length === 0 ? null : (
            <Note>{m(msg("Sent to the app, in its own words"))}</Note>
          )}
          {list(card.rows, false)}
          {list(card.texts, true)}
          {card.more.length === 0 ? null : (
            <>
              {line}
              <Note>{m(msg("Also sent to the app, in its own words"))}</Note>
              {list(card.more, false)}
            </>
          )}
          {card.empty.map((sentence) => (
            <Note key={sentence}>{sentence}</Note>
          ))}
        </ScrollViewContent>
      </ScrollView>
      {line}
      {props.closed === null ? (
        <>
          <Note>{card.once}</Note>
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
        <Note>{props.closed}</Note>
      )}
      {props.notice === null ? null : <Note>{props.notice}</Note>}
    </View>
  );
}

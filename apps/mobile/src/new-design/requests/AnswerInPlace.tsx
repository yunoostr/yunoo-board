import { botWillAnswer } from "@yunoo/client-runtime/state/answerInPlace";
import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import type { EnvironmentId, ScopedThreadRef } from "@yunoo/contracts";
import { T, useGT, Var } from "gt-react-native";
import {
  type ComponentRef,
  type RefObject,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { Keyboard, Pressable, View } from "react-native";

import { BotFace } from "../../components/BotFace";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppTextInput as TextInput } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { useNowMinuteMs } from "../../lib/clock";
import type { WritingIn } from "../../state/conversation-asks";
import { useThreadShell } from "../../state/entities";
import { ND } from "../metrics";
import { NdText } from "../NdText";
import { BotName, CardButton, CardLine } from "./ConversationCard";
import { useAnswerFieldStyle } from "./useAnswerFieldStyle";
import { useAnswerGuard } from "./useAnswerGuard";
import { useAnswerInPlace } from "./useAnswerInPlace";

const FACE = 18;

/** What the field needs from the conversation it is in. */
export interface InPlaceView {
  /** The machine does not respond: nothing can be sent until it is back. */
  readonly offline: boolean;
  readonly onWritingChange: (field: WritingIn, writing: boolean) => void;
  /** Where the field ends, from the top of its row. */
  readonly onFieldLayout: (rowId: string, bottom: number) => void;
}

/** The row a field stands in: its id in the list, and its frame. */
export interface FieldRow {
  readonly id: string;
  readonly ref: RefObject<ComponentRef<typeof View> | null>;
}

/** Whether the bot asked is about to answer. */
export const useBotWillAnswer = (taskRef: ScopedThreadRef | null, askedAt: string): boolean =>
  botWillAnswer(askedAt, useThreadShell(taskRef), useNowMinuteMs());

/**
 * The last lines of a question from one bot to another while it waits: who will answer, and the
 * person's way to answer first. In the task that has the question as in the thread that asked.
 */
export function AnswerInPlace(props: {
  readonly environmentId: EnvironmentId;
  readonly questionId: string;
  readonly view: InPlaceView;
  readonly row: FieldRow;
  /** The task of the bot that has to answer. */
  readonly taskRef: ScopedThreadRef | null;
  readonly askedAt: string;
  readonly askerName: string;
  /** Null for a bot that is gone. */
  readonly to: ShownBot | null;
  readonly toName: string;
  /** Set under the words of a card, whose own line it then takes. */
  readonly inCard: boolean;
  /** Told before the field opens or closes, to keep what is read in place. */
  readonly onFold: (rowId: string, byHand: boolean) => void;
}) {
  const { askerName, environmentId, inCard, questionId, row, taskRef, to, toName, view } = props;
  const gt = useGT();
  const answer = useAnswerInPlace(environmentId, questionId);
  const willAnswer = useBotWillAnswer(taskRef, props.askedAt);
  const { key, open, send } = answer;
  const [asksFocus, setAsksFocus] = useState(false);
  const guarded = useAnswerGuard(`${questionId}:${open}`);
  const sending = send?.status === "sending";
  const locked = sending || send?.status === "closed";
  const toggle = () =>
    guarded(() => {
      if (open) Keyboard.dismiss();
      props.onFold(row.id, true);
      setAsksFocus(!open);
      answer.setOpen(!open);
    });
  const submit = () => {
    if (locked || view.offline || !answer.ready) return;
    guarded(() => {
      Keyboard.dismiss();
      void answer.submit();
    });
  };
  const problem =
    send?.status === "failed"
      ? send.message
      : answer.tooLong
        ? gt`This answer is too long to send. Shorten it.`
        : null;
  return (
    <View
      className={cn(!inCard && "mt-1 mb-2 overflow-hidden rounded-[21px] border border-nd-fill")}
    >
      <View
        className={cn("flex-row items-center", inCard && "border-t border-nd-fill")}
        style={{
          gap: inCard ? 21 : 12,
          paddingLeft: inCard ? 21 : 16,
          paddingRight: 16,
          paddingTop: 10,
        }}
      >
        {to === null ? null : (
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <BotFace environmentId={environmentId} bot={to} mood="idle" size={FACE} />
          </View>
        )}
        <NdText size="secondary" className="min-w-0 flex-1 text-nd-muted">
          {open ? (
            <T>
              <Var>
                <BotName>{askerName}</BotName>
              </Var>{" "}
              will get your answer instead of the one from <Var>{toName}</Var>.
            </T>
          ) : willAnswer ? (
            gt`${{ name: toName }} will answer. There is nothing for you to do.`
          ) : (
            gt`${{ name: toName }} has not answered yet.`
          )}
        </NdText>
      </View>
      {open ? (
        <Field
          fieldKey={key}
          view={view}
          row={row}
          text={answer.text}
          label={gt`${{ label: gt`Your answer` }}, for ${{ name: askerName }}`}
          autoFocus={asksFocus}
          locked={locked}
          sending={sending}
          ready={answer.ready && !view.offline}
          onType={answer.type}
          onSubmit={submit}
        />
      ) : null}
      {open && problem !== null ? (
        <CardLine inset={16}>
          <NdText
            size="secondary"
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            className="text-nd-negative"
          >
            {problem}
          </NdText>
        </CardLine>
      ) : null}
      {open && view.offline ? (
        <CardLine inset={16}>
          <NdText size="secondary" accessibilityLiveRegion="polite" className="text-nd-muted">
            {gt`The machine does not respond. You can answer once it is back.`}
          </NdText>
        </CardLine>
      ) : null}
      <View
        className={cn(open && "border-t border-nd-fill")}
        style={{ paddingHorizontal: 16, paddingVertical: 10 }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: locked }}
          disabled={locked}
          onPress={toggle}
          className="items-center justify-center rounded-full border border-nd-fill px-4 py-2 active:bg-nd-bubble disabled:opacity-40"
          style={{ minHeight: ND.touch }}
        >
          <NdText size="secondary" weight="medium" className="text-center">
            {open ? gt`Let ${{ name: toName }} answer` : gt`Answer in its place`}
          </NdText>
        </Pressable>
      </View>
    </View>
  );
}

function Field(props: {
  readonly fieldKey: string;
  readonly view: InPlaceView;
  readonly row: FieldRow;
  readonly text: string;
  readonly label: string;
  readonly autoFocus: boolean;
  readonly locked: boolean;
  readonly sending: boolean;
  readonly ready: boolean;
  readonly onType: (text: string) => void;
  readonly onSubmit: () => void;
}) {
  const { fieldKey, locked, ready, row, sending, text, view } = props;
  const gt = useGT();
  const inputStyle = useAnswerFieldStyle();
  const frame = useRef<ComponentRef<typeof View>>(null);
  const [writing, setWriting] = useState(false);
  const setWritingHere = (next: boolean) => {
    setWriting(next);
    view.onWritingChange({ id: fieldKey, rowId: row.id }, next);
  };
  const release = useEffectEvent(() => {
    if (writing) view.onWritingChange({ id: fieldKey, rowId: row.id }, false);
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a field that leaves the native list does not say that it lost the keyboard
  useEffect(() => () => release(), []);
  // The input owns its text: a controlled value would discard iOS's pending autocorrection.
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [initialText] = useState(text);
  const nativeText = useRef(text);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- pushes what was typed in the question's other place into the uncontrolled native input
  useEffect(() => {
    if (text === nativeText.current) return;
    nativeText.current = text;
    input.current?.setNativeProps({ text });
  }, [text]);
  const measure = () => {
    if (row.ref.current === null) return;
    frame.current?.measureLayout(row.ref.current, (_x, y, _width, height) =>
      view.onFieldLayout(row.id, y + height),
    );
  };
  return (
    <View
      ref={frame}
      collapsable={false}
      onLayout={measure}
      className={cn("mt-2.5 flex-row items-end border-t border-nd-fill", writing && "bg-nd-bubble")}
      style={{ paddingLeft: 16, paddingRight: 9, paddingVertical: 5 }}
    >
      <View className="min-w-0 flex-1">
        <TextInput
          ref={input}
          defaultValue={initialText}
          autoFocus={props.autoFocus}
          multiline
          submitBehavior="newline"
          editable={!locked}
          placeholder={gt`Your answer`}
          accessibilityLabel={props.label}
          onChangeText={(next) => {
            nativeText.current = next;
            props.onType(next);
          }}
          onFocus={() => setWritingHere(true)}
          onBlur={() => setWritingHere(false)}
          className="rounded-none border-0 bg-transparent font-sans text-nd-text"
          style={inputStyle}
        />
      </View>
      <View className="shrink-0">
        <CardButton
          label={sending ? gt`Sending` : gt({ context: "button that sends an answer" })`Send`}
          tone={ready ? "strong" : "quiet"}
          disabled={locked || !ready}
          busy={sending}
          onPress={props.onSubmit}
        >
          {sending ? (
            <AppActivityIndicator size="small" colorClassName="accent-nd-strong-text" />
          ) : null}
        </CardButton>
      </View>
    </View>
  );
}

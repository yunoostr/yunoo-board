import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import type { EnvironmentId } from "@yunoo/contracts";
import { T, useGT, Var } from "gt-react-native";
import { type ReactNode, type Ref, type ComponentRef } from "react";
import { Pressable, View } from "react-native";

import { BotFace } from "../../components/BotFace";
import { cn } from "../../lib/cn";
import { CHAT } from "../chat/chatMetrics";
import { ND } from "../metrics";
import { NdText } from "../NdText";
import { useLargeText } from "../useLargeText";

const FACE = 28;
const PADDING = 16;
/** Where the words of a card start: under its title, past the bot's face. */
const TITLE_INSET = PADDING + FACE + PADDING;

export type CardHeadRef = Ref<ComponentRef<typeof View>>;

/** How far a line of a card starts from its edge. With large text the words take the whole width. */
export function useTitleInset(hasFace: boolean): number {
  const large = useLargeText();
  return hasFace && !large ? TITLE_INSET : PADDING;
}

/** A name in a line of the app. */
export const BotName = ({ children }: { readonly children: string }) => (
  <NdText size="secondary" weight="medium">
    {children}
  </NdText>
);

/**
 * What a bot asks, where it came in the conversation. The first line is the app's: who asks, and
 * whom. What the bot wrote stands under it, so its text never passes for the app's.
 */
export function ConversationCard(props: {
  /** Null for a thread without a bot, and for a bot that is gone. */
  readonly bot: ShownBot | null;
  readonly environmentId: EnvironmentId;
  readonly who: ReactNode;
  /** The whole card in one sentence, for a screen reader. */
  readonly spoken: string;
  readonly time: string;
  /** Before the time: which question of several this is. */
  readonly count?: string | null;
  /** Nothing is asked of the person. */
  readonly quiet?: boolean;
  readonly title: ReactNode;
  readonly detail?: ReactNode;
  readonly corner?: ReactNode;
  /** What the way back to the card gives a screen reader's focus to. */
  readonly headRef?: CardHeadRef;
  readonly children?: ReactNode;
}) {
  // Read apart from the rest: the compiler takes what holds a ref for one, and gives up on the card.
  const { bot, headRef, quiet = false, ...card } = props;
  const large = useLargeText();
  const at = [card.count, card.time].filter(Boolean).join("  ");
  return (
    <View style={{ paddingBottom: CHAT.turnGap }}>
      <View
        className="overflow-hidden border border-nd-fill bg-nd-canvas"
        style={{ borderRadius: ND.bubbleRadius }}
      >
        <View
          className={cn(large ? "gap-2" : "flex-row")}
          style={{ gap: PADDING, paddingHorizontal: PADDING, paddingTop: 14, paddingBottom: 14 }}
        >
          {bot === null ? null : (
            <View
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={{ paddingTop: 4 }}
            >
              <BotFace
                environmentId={card.environmentId}
                bot={bot}
                mood={quiet ? "idle" : "waiting"}
                size={FACE}
                smallBadge
              />
            </View>
          )}
          <View className={cn("min-w-0", !large && "flex-1")}>
            <View className="flex-row items-start gap-3">
              <View
                ref={headRef}
                accessible
                accessibilityRole="header"
                accessibilityLabel={card.spoken}
                accessibilityValue={{ text: at }}
                className="min-w-0 flex-1 flex-row flex-wrap items-baseline justify-between gap-x-3"
              >
                <NdText size="secondary" className="shrink text-nd-muted">
                  {card.who}
                </NdText>
                <NdText size="note" className="tabular-nums text-nd-muted">
                  {at}
                </NdText>
              </View>
              {card.corner}
            </View>
            <View style={{ paddingTop: 2 }}>{card.title}</View>
            {card.detail === undefined || card.detail === null ? null : (
              <View style={{ paddingTop: 3 }}>{card.detail}</View>
            )}
          </View>
        </View>
        {card.children}
      </View>
    </View>
  );
}

/** A line under the card's words, that starts where they start. */
export function CardLine(props: { readonly inset: number; readonly children: ReactNode }) {
  return (
    <View
      className="border-t border-nd-fill"
      style={{ paddingLeft: props.inset, paddingRight: PADDING, paddingVertical: 10 }}
    >
      {props.children}
    </View>
  );
}

/** « Nour is waiting for your answer », or the agent of a thread without a bot. */
export function WaitsForYou({ name }: { readonly name: string | null }) {
  return name === null ? (
    <T>The agent is waiting for your answer</T>
  ) : (
    <T>
      <Var>
        <BotName>{name}</BotName>
      </Var>{" "}
      is waiting for your answer
    </T>
  );
}

/** A button of a card, as tall to the finger as any other and lower to the eye. */
export function CardButton(props: {
  readonly label: string;
  readonly children?: ReactNode;
  readonly tone: "strong" | "quiet";
  readonly disabled?: boolean;
  readonly busy?: boolean;
  readonly onPress: () => void;
}) {
  const strong = props.tone === "strong";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled === true, busy: props.busy === true }}
      disabled={props.disabled}
      onPress={props.onPress}
      className="shrink-0 justify-center self-start active:opacity-70"
      style={{ minHeight: ND.touch }}
    >
      <View
        className={cn(
          "min-h-[38px] flex-row items-center justify-center gap-2 rounded-full px-[17px] py-1.5",
          strong ? "bg-nd-strong" : "bg-nd-fill",
        )}
      >
        {props.children}
        <NdText
          size="secondary"
          weight="medium"
          className={cn(
            "shrink",
            strong
              ? "text-nd-strong-text"
              : props.disabled
                ? "text-nd-fill-muted"
                : "text-nd-fill-text",
          )}
        >
          {props.label}
        </NdText>
      </View>
    </Pressable>
  );
}

/** Leads to the task of the bot that asks. */
export function OpenTaskButton(props: { readonly name: string; readonly onPress: () => void }) {
  const gt = useGT();
  return (
    <CardButton
      tone="quiet"
      label={gt`Open ${{ name: props.name }}'s task`}
      onPress={props.onPress}
    />
  );
}

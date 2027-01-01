import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { View } from "react-native";

import { BotFace } from "../../components/BotFace";
import { Button, type ButtonProps } from "../../components/ui/Button";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { cn } from "../../lib/cn";
import { ND } from "../metrics";
import { NdIcon } from "../NdIcon";
import { NdRow } from "../NdRow";
import { NdText } from "../NdText";

const STACK_FACE = 26;
/** Faces shown before a count takes over. */
const STACK_MAX = 3;

/** In place of the face of a bot that cannot be read. */
function UnreadableFace(props: { readonly size: number }) {
  return (
    <View
      className="rounded-full border border-dashed border-nd-faint"
      style={{ width: props.size, height: props.size }}
    />
  );
}

/** The bots that have something, at the end of its row. */
export function BotFaces(props: {
  readonly environmentId: EnvironmentId;
  readonly bots: ReadonlyArray<Bot>;
  /** Those that cannot be read: only their id is known. */
  readonly unreadable?: ReadonlyArray<string>;
}) {
  const { bots, environmentId, unreadable = [] } = props;
  const faces = [
    ...bots.map((bot) => ({
      id: bot.id as string,
      name: bot.name,
      face: (
        <BotFace environmentId={environmentId} bot={bot} mood="idle" size={STACK_FACE} smallBadge />
      ),
    })),
    ...unreadable.map((id) => ({ id, name: id, face: <UnreadableFace size={STACK_FACE} /> })),
  ];
  if (faces.length === 0) return null;
  const shown = faces.length > STACK_MAX ? faces.slice(0, STACK_MAX - 1) : faces;
  return (
    <View
      className="shrink-0 flex-row items-center"
      accessible
      accessibilityLabel={faces.map(({ name }) => name).join(", ")}
    >
      {shown.map(({ id, face }, index) => (
        <View key={id} style={{ marginLeft: index === 0 ? 0 : -7 }}>
          {face}
        </View>
      ))}
      {shown.length === faces.length ? null : (
        <NdText size="caption" className="text-nd-faint" style={{ marginLeft: 5 }}>
          {`+${faces.length - shown.length}`}
        </NdText>
      )}
    </View>
  );
}

/** A sentence of a page, with what to do about it under it. */
export function Note(props: {
  readonly tone?: "plain" | "text" | "warning" | "error";
  readonly children: string;
  readonly action?: ReactNode;
}) {
  const { tone = "plain" } = props;
  return (
    <View style={{ gap: 10, paddingHorizontal: ND.gutter, paddingVertical: 8 }}>
      <NdText
        size="secondary"
        accessibilityRole={tone === "error" || tone === "warning" ? "alert" : undefined}
        className={cn(
          tone === "plain" && "text-nd-muted",
          tone === "warning" && "text-nd-attention",
          tone === "error" && "text-nd-negative",
        )}
      >
        {props.children}
      </NdText>
      {props.action === undefined ? null : (
        <View className="flex-row flex-wrap" style={{ gap: 8 }}>
          {props.action}
        </View>
      )}
    </View>
  );
}

export function SmallButton(props: Omit<ButtonProps, "size">) {
  return <Button size="compact" {...props} />;
}

/** What a page is about: its mark, its name, and what it is for. */
export function PageSubject(props: {
  /** `ND.emptyFace` wide. */
  readonly mark: ReactNode;
  readonly name: string;
  readonly description: string;
  /** Under them, such as a state. */
  readonly state?: string | undefined;
}) {
  return (
    <View
      className="items-center"
      style={{ gap: 6, paddingHorizontal: ND.gutter, paddingTop: 12, paddingBottom: 12 }}
    >
      {props.mark}
      <NdText
        size="profileTitle"
        accessibilityRole="header"
        className="text-center"
        style={{ marginTop: 8 }}
      >
        {props.name}
      </NdText>
      {props.description === "" ? null : (
        <NdText className="text-center text-nd-muted">{props.description}</NdText>
      )}
      {props.state === undefined ? null : (
        <NdText size="secondary" className="text-center text-nd-faint">
          {props.state}
        </NdText>
      )}
    </View>
  );
}

/** A bot, and whether it has the thing its page is about. */
export function BotAccessRow(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly has: boolean;
  /** Under its name; its role when left out. */
  readonly note?: string;
  readonly pending?: boolean;
  /** Why its switch does not move: said in place of the role. */
  readonly locked?: string | undefined;
  readonly disabled?: boolean;
  readonly onChange: (has: boolean) => void;
  /** More to choose about it, such as what it may do. */
  readonly onPress?: (() => void) | undefined;
}) {
  const { bot, environmentId, locked, onPress, pending = false } = props;
  return (
    <NdRow
      leading={
        <BotFace environmentId={environmentId} bot={bot} mood="idle" size={ND.rowFace} smallBadge />
      }
      title={bot.name}
      subtitle={locked ?? props.note ?? bot.role ?? undefined}
      trailing={
        <ThemedSwitch
          accessibilityLabel={bot.name}
          value={props.has}
          disabled={pending || props.disabled === true || locked !== undefined}
          onValueChange={props.onChange}
        />
      }
      {...(onPress === undefined ? {} : { onPress })}
    />
  );
}

/** A bot that has the thing its page is about and cannot be read: only its id is known. */
export function UnreadableBotRow(props: {
  readonly id: string;
  readonly note: string;
  readonly has?: boolean;
  readonly disabled: boolean;
  readonly onChange: (has: boolean) => void;
}) {
  return (
    <NdRow
      leading={<UnreadableFace size={ND.rowFace} />}
      title={props.id}
      subtitle={props.note}
      trailing={
        <ThemedSwitch
          accessibilityLabel={props.id}
          value={props.has ?? true}
          disabled={props.disabled}
          onValueChange={props.onChange}
        />
      }
    />
  );
}

/** What something allows, one line each. */
export function CheckList(props: { readonly items: ReadonlyArray<string> }) {
  return props.items.map((item) => (
    <View
      key={item}
      className="flex-row"
      style={{ gap: ND.rowGap, paddingHorizontal: ND.gutter, paddingVertical: 7 }}
    >
      <View style={{ paddingTop: 2 }}>
        <NdIcon name="checkmark" size={ND.smallIcon} tintColorClassName="accent-nd-muted" />
      </View>
      <NdText className="min-w-0 flex-1">{item}</NdText>
    </View>
  ));
}

/** Rows, some at a time: a list can hold thousands. Give it a `key` when its list is another one. */
export function PagedRows<A>(props: {
  readonly items: ReadonlyArray<A>;
  /** How many are there first; "Show more" then adds `PAGE` of them. */
  readonly first?: number;
  readonly children: (item: A) => ReactNode;
}) {
  const gt = useGT();
  const [limit, setLimit] = useState(props.first ?? PAGE);
  return (
    <>
      {props.items.slice(0, limit).map(props.children)}
      {props.items.length > limit ? (
        <View className="items-start" style={{ paddingHorizontal: ND.gutter, paddingVertical: 8 }}>
          <SmallButton label={gt`Show more`} onPress={() => setLimit(limit + PAGE)} />
        </View>
      ) : null}
    </>
  );
}

const PAGE = 40;

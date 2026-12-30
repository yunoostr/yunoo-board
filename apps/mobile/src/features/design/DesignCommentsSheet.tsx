import type { DesignElements } from "@yunoo/client-runtime/state/design";
import type { DesignComment } from "@yunoo/client-runtime/state/design-comments";
import type { DesignCommentRow, EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { useRef } from "react";
import { View } from "react-native";

import { BotFace } from "../../components/BotFace";
import { ND } from "../../new-design/metrics";
import { NdIconButton } from "../../new-design/NdHeader";
import { NdRow, NdRowIcon, NdSectionTitle } from "../../new-design/NdRow";
import { NdSheet } from "../../new-design/NdSheet";
import { NdText } from "../../new-design/NdText";
import { useEnvironmentBots } from "../../state/bot-directory";
import { designName } from "./design-names";
import { BarButton } from "./DesignCommentForm";
import type { DesignCommenting } from "./useDesignCommenting";

/** The comments that wait to be sent, and what bots did about those that were. */
export function DesignCommentsSheet({
  open,
  environmentId,
  elements,
  commenting,
  onGo,
  onClose,
}: {
  readonly open: boolean;
  readonly environmentId: EnvironmentId;
  readonly elements: DesignElements;
  readonly commenting: DesignCommenting;
  /** Brings an element into view. */
  readonly onGo: (elementId: string) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { comments, present, rows, bot, blocked } = commenting;
  /** The one to write in once the sheet is gone: the keyboard would come under it. */
  const next = useRef<DesignComment | null>(null);
  const nameOf = (elementId: string) => {
    const element = elements.get(elementId);
    return element === undefined ? null : (designName(element) ?? gt`This element`);
  };
  return (
    <NdSheet
      open={open}
      title={gt`Comments`}
      onClose={onClose}
      onClosed={() => {
        if (next.current !== null) commenting.edit(next.current);
        next.current = null;
      }}
    >
      {comments.map((comment) => {
        const place = nameOf(comment.elementId);
        return (
          <NdRow
            key={comment.id}
            icon="text.bubble"
            title={comment.text}
            subtitle={
              place ?? gt`This element was deleted. Its comment stays here and is not sent.`
            }
            disabled={commenting.isSending}
            onPress={
              place === null
                ? undefined
                : () => {
                    next.current = comment;
                    onGo(comment.elementId);
                    onClose();
                  }
            }
            trailing={
              commenting.isSending ? undefined : (
                <NdIconButton
                  icon="trash"
                  label={gt`Remove this comment`}
                  size={ND.smallIcon}
                  onPress={() => commenting.remove(comment.id)}
                />
              )
            }
          />
        );
      })}
      {comments.length === 0 ? null : (
        <View style={{ paddingHorizontal: ND.gutter, paddingVertical: 10 }}>
          {blocked !== null ? (
            <NdText size="secondary" className="text-nd-muted">
              {blocked === "no-bot"
                ? gt`Only a bot can open a design. Open a thread with a bot to send your comments.`
                : gt`Send a first message to a bot in this thread. Your comments can go after it.`}
            </NdText>
          ) : (
            <View className="flex-row">
              <BarButton
                isMain
                label={
                  commenting.isSending
                    ? gt`Sending…`
                    : bot === null
                      ? gt({ context: "verb, sends the message" })`Send`
                      : gt`Send to ${{ name: bot.name }}`
                }
                disabled={present.length === 0 || commenting.isSending}
                onPress={() => {
                  commenting.send();
                  onClose();
                }}
              />
            </View>
          )}
        </View>
      )}
      {rows.length === 0 ? null : (
        <>
          <NdSectionTitle
            first={comments.length === 0}
          >{gt`Answers to your comments`}</NdSectionTitle>
          {commenting.canCompare ? (
            <NdRow
              icon="clock.arrow.circlepath"
              title={gt`See before the changes`}
              onPress={() => {
                commenting.showBefore(true);
                onClose();
              }}
            />
          ) : null}
          {rows.map((row) => (
            <AnswerRow
              key={`${row.messageId}:${row.elementId}`}
              row={row}
              environmentId={environmentId}
              place={nameOf(row.elementId)}
              onPress={() => {
                commenting.point(row.elementId);
                onGo(row.elementId);
                onClose();
              }}
            />
          ))}
        </>
      )}
    </NdSheet>
  );
}

function AnswerRow({
  row,
  environmentId,
  place,
  onPress,
}: {
  readonly row: DesignCommentRow;
  readonly environmentId: EnvironmentId;
  /** Null for an element that is no longer in the design. */
  readonly place: string | null;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const bot = useEnvironmentBots(environmentId).find(({ id }) => id === row.botId);
  const name = bot?.name ?? gt`A deleted bot`;
  const said = row.answer ?? gt`${{ name }} has not answered yet.`;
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
      title={row.comments.join("\n")}
      subtitle={
        <>
          <NdText size="secondary" className="mt-px text-nd-muted">
            {place ?? gt`This element was deleted.`}
          </NdText>
          <NdText size="secondary" className="mt-px">
            {row.state === "undone" ? gt`Undone. The element is as it was before.` : said}
          </NdText>
        </>
      }
      onPress={place === null ? undefined : onPress}
    />
  );
}

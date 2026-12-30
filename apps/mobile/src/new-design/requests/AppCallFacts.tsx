import {
  type AppCallCard,
  type AppCallField,
  appCallIsolated,
  type AppCallText,
} from "@yunoo/client-runtime/state/app-call-approval";
import { msg, useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { useFormattingLocale } from "../../i18n/formattingLocale";
import { NdText } from "../NdText";
import { RequestFact, RequestWarning } from "./RequestBubble";

/** Everything a field holds, however long. Signs that pass for others are named and tinted. */
function CallText({ text }: { readonly text: AppCallText }) {
  const locale = useFormattingLocale();
  const code = text.code || text.date !== null;
  return (
    <>
      {text.date === null ? null : (
        <NdText>
          {new Intl.DateTimeFormat(locale, {
            dateStyle: "full",
            ...(text.date.time ? { timeStyle: "short" } : {}),
            timeZone: "UTC",
          }).format(text.date.at)}
        </NdText>
      )}
      <NdText size={code ? "secondary" : "body"} className={code ? "font-mono" : undefined}>
        {text.parts.map((piece, index) =>
          piece.mark ? (
            <NdText
              // oxlint-disable-next-line react/no-array-index-key -- parts never reorder and two may read alike
              key={index}
              size={code ? "secondary" : "body"}
              className={
                code ? "bg-nd-attention font-mono text-black" : "bg-nd-attention text-black"
              }
            >
              {appCallIsolated(` ${piece.text} `)}
            </NdText>
          ) : (
            appCallIsolated(piece.text)
          ),
        )}
      </NdText>
    </>
  );
}

function Fields({
  fields,
  labelOf,
}: {
  readonly fields: ReadonlyArray<AppCallField>;
  readonly labelOf?: (label: string) => string;
}) {
  const m = useMessages();
  return fields.map((field, index) => (
    // oxlint-disable-next-line react/no-array-index-key -- fields never reorder and two may share a label
    <RequestFact key={index} label={labelOf === undefined ? field.label : labelOf(field.label)}>
      <CallText text={field.text} />
      {field.address && field.text.lookAlike ? (
        <RequestWarning>
          {m(
            msg(
              "A letter in this address looks like another one: it may not be the right person. It is shown with its code.",
            ),
          )}
        </RequestWarning>
      ) : null}
    </RequestFact>
  ));
}

/** What a bot sends to an app: the account, who asked, each field in order, and what is empty. */
export function AppCallFacts(props: {
  readonly card: AppCallCard;
  /** The bot that wrote it. */
  readonly author: string | null;
}) {
  const { card, author } = props;
  const gt = useGT();
  const m = useMessages();
  const said = card.askers
    .flatMap((asker) => asker.said)
    .join(" ")
    .trim();
  return (
    <>
      {card.warnings.map((warning) => (
        <RequestWarning key={warning}>{warning}</RequestWarning>
      ))}
      <RequestFact label={gt({ context: "the app and the account an action goes through" })`With`}>
        {card.where}
      </RequestFact>
      {card.tool === null ? null : (
        <RequestFact label={gt({ context: "an app's tool" })`Tool`}>
          <NdText size="secondary" className="font-mono">
            {card.tool}
          </NdText>
        </RequestFact>
      )}
      {said === "" ? null : <RequestFact label={gt`Asked by`}>{said}</RequestFact>}
      {card.tool === null || card.rows.length + card.texts.length === 0 ? null : (
        <NdText size="secondary" className="text-nd-muted">
          {m(msg("Sent to the app, in its own words"))}
        </NdText>
      )}
      <Fields fields={card.rows} />
      <Fields
        fields={card.texts}
        labelOf={(label) =>
          author === null ? label : gt`${{ label }}, written by ${{ name: author }}`
        }
      />
      {card.more.length === 0 ? null : (
        <NdText size="secondary" className="text-nd-muted">
          {m(msg("Also sent to the app, in its own words"))}
        </NdText>
      )}
      <Fields fields={card.more} />
      {card.empty.length === 0 ? null : (
        <View className="gap-1">
          {card.empty.map((sentence) => (
            <NdText key={sentence} size="secondary" className="text-nd-muted">
              {sentence}
            </NdText>
          ))}
        </View>
      )}
    </>
  );
}

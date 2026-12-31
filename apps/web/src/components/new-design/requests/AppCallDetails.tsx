import type { AppCallCard, AppCallField } from "@yunoo/client-runtime/state/app-call-approval";
import { T, useGT } from "gt-react";
import { TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";

import { CallText } from "../../chat/AppCallCard";
import { RequestFact, RequestFacts, RequestLetter, RequestNote } from "./RequestCard";

function Warning({ children }: { readonly children: ReactNode }) {
  return (
    <span className="flex items-start gap-2 text-warning-foreground">
      <TriangleAlertIcon aria-hidden className="mt-0.75 size-3.5 shrink-0" />
      <span className="min-w-0">{children}</span>
    </span>
  );
}

function Fields({ fields }: { readonly fields: ReadonlyArray<AppCallField> }) {
  return fields.map((field, index) => (
    // oxlint-disable-next-line react/no-array-index-key -- fields never reorder and two may share a label
    <RequestFact key={index} label={field.label}>
      <CallText text={field.text} name={field.label} />
      {field.address && field.text.lookAlike ? (
        <Warning>
          <T>
            A letter in this address looks like another one: it may not be the right person. It is
            shown with its code.
          </T>
        </Warning>
      ) : null}
    </RequestFact>
  ));
}

/** Everything a bot's call sends to an app: the account, each field, the texts, what is empty. */
export function AppCallDetails({
  card,
  writer,
}: {
  readonly card: AppCallCard;
  /** The bot or the sub-agent that wrote the texts it sends, null when none is known. */
  readonly writer: string | null;
}) {
  const gt = useGT();
  const author = writer === null ? gt`Written by the agent` : gt`Written by ${{ name: writer }}`;
  return (
    <>
      {card.warnings.map((warning) => (
        <div key={warning} className="px-3.5 py-2">
          <Warning>{warning}</Warning>
        </div>
      ))}
      <RequestFacts>
        <RequestFact label={gt({ context: "an app's account" })`Account`}>{card.where}</RequestFact>
        {card.tool === null ? null : (
          <RequestFact label={gt({ context: "an app's tool" })`Tool`}>
            <code className="font-mono text-xs">{card.tool}</code>
          </RequestFact>
        )}
        {card.tool === null ? <Fields fields={card.rows} /> : null}
      </RequestFacts>
      {card.tool === null || card.rows.length + card.texts.length === 0 ? null : (
        <RequestNote>
          <T>Sent to the app, in its own words</T>
        </RequestNote>
      )}
      {card.tool === null || card.rows.length === 0 ? null : (
        <RequestFacts>
          <Fields fields={card.rows} />
        </RequestFacts>
      )}
      {card.texts.map((field, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- texts never reorder and two may share a label
        <RequestLetter key={index} title={field.label} author={author}>
          <CallText text={field.text} name={field.label} />
        </RequestLetter>
      ))}
      {card.more.length === 0 ? null : (
        <div>
          <RequestNote className="pb-0">
            <T>Also sent to the app, in its own words</T>
          </RequestNote>
          <RequestFacts>
            <Fields fields={card.more} />
          </RequestFacts>
        </div>
      )}
      {card.empty.map((sentence) => (
        <RequestNote key={sentence}>{sentence}</RequestNote>
      ))}
    </>
  );
}

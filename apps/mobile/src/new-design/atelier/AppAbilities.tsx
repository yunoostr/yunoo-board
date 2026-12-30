import { readAbilities, writeAbilities } from "@yunoo/client-runtime/atelier/appActions";
import type { YunooApp } from "@yunoo/client-runtime/atelier/apps";
import type { EnvironmentId } from "@yunoo/contracts";
import { part, plural, useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { appEnvironment } from "../../state/apps";
import { useEnvironmentQuery } from "../../state/query";
import { ND } from "../metrics";
import { NdText } from "../NdText";
import { useAbilityLabels, useLevelText, useYunooAbilities } from "./appTexts";
import { CheckList, Note, SmallButton } from "./AtelierParts";

function Abilities(props: {
  readonly title: string;
  readonly items: ReadonlyArray<string>;
  /** The actions none of the items tells about. */
  readonly others?: number;
}) {
  const gt = useGT();
  const { items, others = 0 } = props;
  return (
    <>
      <NdText
        size="secondary"
        className="text-nd-muted"
        style={{ paddingHorizontal: ND.gutter, paddingTop: 8, paddingBottom: 4 }}
      >
        {props.title}
      </NdText>
      <CheckList items={items} />
      {items.length + others === 0 ? (
        <Note>{gt({ context: "actions of an app" })`Nothing`}</Note>
      ) : others === 0 ? null : (
        <NdText
          size="secondary"
          className="text-nd-muted"
          style={{
            paddingLeft: ND.gutter + (items.length === 0 ? 0 : ND.smallIcon + ND.rowGap),
            paddingRight: ND.gutter,
            paddingVertical: 7,
          }}
        >
          {items.length === 0
            ? gt`${plural(
                { count: others },
                {
                  one: part`${{ count: others }} action`,
                  other: part`${{ count: others }} actions`,
                },
              )}`
            : gt`${plural(
                { count: others },
                {
                  one: part`and ${{ count: others }} other action`,
                  other: part`and ${{ count: others }} other actions`,
                },
              )}`}
        </NdText>
      )}
    </>
  );
}

/** What each level allows, from the server's own rule; only the words are chosen here. */
export function AppAbilities(props: {
  readonly environmentId: EnvironmentId;
  readonly slug: string;
}) {
  const gt = useGT();
  const labels = useAbilityLabels();
  const [all, setAll] = useState(false);
  const { environmentId, slug } = props;
  const { data, error, refresh } = useEnvironmentQuery(
    appEnvironment.actions({ environmentId, input: { app: slug } }),
  );
  if (data === null && error === null) return <Note>{gt`Reading what this app can do…`}</Note>;
  if (data === null || data.problem !== undefined) {
    return (
      <Note action={<SmallButton label={gt`Try again`} onPress={refresh} />}>
        {gt`What this app can do could not be read.`}
      </Note>
    );
  }
  const read = readAbilities(data.read, slug);
  const write = writeAbilities(data.write, slug);
  const count = data.read.length + data.write.length;
  return (
    <>
      <Abilities
        title={gt`With Read`}
        {...(all
          ? { items: data.read.map(({ title }) => title) }
          : { items: read.shown.map((id) => labels.read[id]), others: read.others })}
      />
      <Abilities
        title={gt`With Read and write, in addition`}
        {...(all
          ? { items: data.write.map(({ title }) => title) }
          : { items: write.shown.map((id) => labels.write[id]), others: write.others })}
      />
      {count === 0 ? null : (
        <View
          className="items-start"
          style={{ paddingHorizontal: ND.gutter, paddingVertical: 8 }}
        >
          <SmallButton
            label={
              all
                ? gt`Show less`
                : gt`${plural(
                    { count },
                    {
                      one: part`See the ${{ count }} action, by its name`,
                      other: part`See the ${{ count }} actions, one by one`,
                    },
                  )}`
            }
            onPress={() => setAll(!all)}
          />
        </View>
      )}
    </>
  );
}

/** The same for an app Yunoo connects itself. */
export function YunooAbilities(props: { readonly yunoo: YunooApp }) {
  const gt = useGT();
  const levels = useLevelText();
  const abilities = useYunooAbilities()(props.yunoo);
  return (
    <>
      <Abilities title={levels.read.label} items={abilities.read} />
      <Abilities
        title={gt({ context: "what a bot may do with an app" })`Write`}
        items={abilities.write}
      />
    </>
  );
}

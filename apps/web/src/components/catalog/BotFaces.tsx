import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react";

import { ShelfFaces } from "../new-design/atelier/Shelf";

/** The bots that have something, on the right edge of its card. */
export function BotFaces(props: {
  readonly environmentId: EnvironmentId | null;
  readonly bots: ReadonlyArray<Bot>;
}) {
  const gt = useGT();
  const names = props.bots.map((bot) => bot.name).join(", ");
  return <ShelfFaces {...props} names={gt`Bots: ${{ names }}`} />;
}

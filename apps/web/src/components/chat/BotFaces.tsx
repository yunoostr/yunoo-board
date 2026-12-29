import type { Bot, BotId, EnvironmentId } from "@yunoo/contracts";

import { cn } from "~/lib/utils";
import { BotFace } from "../bots/BotFace";

export interface FaceInRow {
  readonly id: BotId;
  readonly faded: boolean;
}

/** One face per bot: faded only once nothing more is expected from it. */
export function uniqueBots(faces: ReadonlyArray<FaceInRow>): ReadonlyArray<FaceInRow> {
  const byId = new Map<BotId, FaceInRow>();
  for (const face of faces) {
    byId.set(face.id, { ...face, faded: face.faded && (byId.get(face.id)?.faded ?? true) });
  }
  return [...byId.values()];
}

const MAX_FACES = 6;

/** Small overlapping faces; a bot that no longer exists has none. The text beside them names them. */
export function BotFaces(props: {
  readonly environmentId: EnvironmentId;
  readonly faces: ReadonlyArray<FaceInRow>;
  readonly bots: ReadonlyArray<Bot>;
}) {
  return (
    <span aria-hidden className="flex shrink-0 -space-x-1.5 rtl:space-x-reverse">
      {props.faces.slice(0, MAX_FACES).map(({ id, faded }) => {
        const bot = props.bots.find((candidate) => candidate.id === id);
        return bot === undefined ? null : (
          <span
            key={id}
            className={cn(
              "flex transition-opacity duration-300 motion-reduce:transition-none",
              faded && "opacity-35",
            )}
          >
            <BotFace environmentId={props.environmentId} bot={bot} size={20} />
          </span>
        );
      })}
    </span>
  );
}

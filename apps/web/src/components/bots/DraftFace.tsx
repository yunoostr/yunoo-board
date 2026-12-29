import type { BotDraft } from "~/state/botDraft";
import { BadgedPicture, Bouille, type BouilleState } from "./Bouille";

/** The face the bot being composed will have: its look, or the photo imported over it. */
export function DraftFace(props: {
  draft: Pick<BotDraft, "shape" | "color" | "accessory" | "photo">;
  size: number;
  state?: BouilleState;
  still?: boolean;
}) {
  const { shape, color, accessory, photo } = props.draft;
  const { size, state = "idle", still = false } = props;
  return photo === null ? (
    <Bouille
      shape={shape}
      color={color}
      accessory={accessory}
      state={state}
      size={size}
      still={still}
      className="shrink-0"
    />
  ) : (
    <BadgedPicture state={state} size={size}>
      <img src={photo} alt="" className="size-full shrink-0 rounded-full object-cover" />
    </BadgedPicture>
  );
}

import type { AtelierServer } from "@yunoo/client-runtime/atelier/servers";
import type { Bot, EnvironmentId, SkillLibraryEntry } from "@yunoo/contracts";
import { Image } from "expo-image";

import { BotFace } from "../../components/BotFace";
import { ProviderIcon } from "../../components/ProviderIcon";
import { IconTile } from "../inbox/InboxFace";
import { NdIcon } from "../NdIcon";

/** The bot a skill was written for, or the agent whose skills it is among. */
export function SkillTile(props: {
  readonly environmentId: EnvironmentId;
  readonly skill: SkillLibraryEntry;
  readonly bots: ReadonlyArray<Bot>;
  readonly size: number;
}) {
  const { environmentId, size, skill } = props;
  const first = skill.versions[0];
  const owner = first?.botId === undefined ? undefined : ownerOf(first.botId, props.bots);
  const inner = Math.round(size * 0.55);
  return (
    <IconTile size={size}>
      {owner !== undefined ? (
        <BotFace
          environmentId={environmentId}
          bot={owner}
          mood="idle"
          size={Math.round(size * 0.7)}
          smallBadge
        />
      ) : first?.origin === "codex" ? (
        <ProviderIcon provider="codex" size={inner} />
      ) : first?.origin === "claude" || first?.origin === "plugin" ? (
        <ProviderIcon provider="claudeAgent" size={inner} />
      ) : (
        <NdIcon name="folder" size={inner} tintColorClassName="accent-nd-muted" />
      )}
    </IconTile>
  );
}

const ownerOf = (id: string, bots: ReadonlyArray<Bot>) => bots.find((bot) => bot.id === id);

/** What stands for a server added by hand: the icon it offers, else a plug. */
export function ServerTile(props: { readonly server: AtelierServer; readonly size: number }) {
  const { server, size } = props;
  const inner = Math.round(size * 0.55);
  const icon = server.status?.icon;
  return (
    <IconTile size={size}>
      {icon === undefined ? (
        <NdIcon name="cable.connector" size={inner} tintColorClassName="accent-nd-muted" />
      ) : (
        <Image
          source={{ uri: icon }}
          contentFit="contain"
          style={{ width: inner, height: inner }}
        />
      )}
    </IconTile>
  );
}

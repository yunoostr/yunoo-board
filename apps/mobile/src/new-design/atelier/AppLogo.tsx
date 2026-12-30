import type { AtelierApp } from "@yunoo/client-runtime/atelier/apps";
import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";
import { Image } from "expo-image";
import { useState } from "react";
import { SvgXml } from "react-native-svg";

import { TRACKER_ICONS } from "../../features/automations/AutomationIcon";
import { SourceControlIcon } from "../../features/projects/SourceControlIcon";
import { IconTile } from "../inbox/InboxFace";
import { NdText } from "../NdText";
import { APP_LOGOS } from "./app-logos";

/** White or blue marks drawn for a black tile. */
const ON_BLACK: ReadonlySet<string> = new Set(["twitter", "composio"]);

/** The services Yunoo connects itself have the marks the rest of the app draws. */
const markOf = (slug: string) =>
  slug === "github" ? sourceControlClients.find("github")?.icon : TRACKER_ICONS[slug];

/**
 * An app's logo on its tile. The server serves the ones Yunoo does not bring; the app's initial
 * holds the place until it is there, and stays when it never comes.
 */
export function AppLogo(props: {
  readonly app: Pick<AtelierApp, "slug" | "name" | "darkLogo">;
  /** The address of any app's logo, to complete with its slug. */
  readonly logos: string | null;
  readonly size: number;
}) {
  const { app, logos, size } = props;
  const [loaded, setLoaded] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const inner = Math.round(size * 0.58);
  const xml = APP_LOGOS.get(app.slug);
  if (xml !== undefined) {
    return (
      <IconTile size={size} {...(ON_BLACK.has(app.slug) ? { className: "bg-black" } : {})}>
        <SvgXml xml={xml} width={inner} height={inner} />
      </IconTile>
    );
  }
  const mark = markOf(app.slug);
  if (mark !== undefined) {
    return (
      <IconTile size={size}>
        <SourceControlIcon icon={mark} size={inner} colorClassName="accent-nd-text" />
      </IconTile>
    );
  }
  const source = logos === null ? null : `${logos}${encodeURIComponent(app.slug)}`;
  const isShown = source !== null && loaded === source;
  return (
    <IconTile size={size} {...(isShown && app.darkLogo ? { className: "bg-white" } : {})}>
      {isShown ? null : (
        <NdText weight="semibold" className="text-nd-muted" allowFontScaling={false}>
          {(Array.from(app.name)[0] ?? "").toUpperCase()}
        </NdText>
      )}
      {source === null || failed === source ? null : (
        <Image
          source={{ uri: source }}
          contentFit="contain"
          style={{ position: "absolute", width: inner, height: inner, opacity: isShown ? 1 : 0 }}
          onLoad={() => setLoaded(source)}
          onError={() => setFailed(source)}
        />
      )}
    </IconTile>
  );
}

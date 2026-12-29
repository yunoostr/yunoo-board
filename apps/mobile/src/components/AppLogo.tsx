import type { AppCallApproval, EnvironmentId } from "@yunoo/contracts";
import { Image } from "expo-image";
import { useState } from "react";
import { View } from "react-native";

import { useAssetUrl } from "../state/assets";
import { AppText } from "./ui/AppText";

const LOGOS = { _tag: "app-logos" } as const;

/** An app's logo, served by the machine. Its initial stays when the logo cannot be had. */
export function AppLogo(props: {
  readonly app: AppCallApproval["app"];
  readonly environmentId: EnvironmentId;
}) {
  const { app } = props;
  const logos = useAssetUrl(props.environmentId, LOGOS);
  const source =
    logos === null
      ? null
      : `${logos.slice(0, logos.lastIndexOf("/") + 1)}${encodeURIComponent(app.slug)}`;
  const [loaded, setLoaded] = useState<string | null>(null);
  const shown = source !== null && loaded === source;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      // Logos are drawn for a light tile.
      className={`size-11 items-center justify-center overflow-hidden rounded-xl border border-border ${shown ? "bg-white" : "bg-subtle"}`}
    >
      {shown ? null : (
        <AppText className="font-yunoo-medium text-lg text-foreground-muted">
          {(Array.from(app.name)[0] ?? "").toUpperCase()}
        </AppText>
      )}
      {source === null ? null : (
        <Image
          source={source}
          contentFit="contain"
          onLoad={() => setLoaded(source)}
          style={{ position: "absolute", width: 28, height: 28, opacity: shown ? 1 : 0 }}
        />
      )}
    </View>
  );
}

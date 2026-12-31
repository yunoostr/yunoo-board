import { useNavigation } from "@react-navigation/native";
import { EnvironmentId, ThreadId } from "@yunoo/contracts";
import { readAloudButtonAction } from "@yunoo/client-runtime/read-aloud";
import { useGT } from "gt-react-native";
import { useSyncExternalStore } from "react";
import { Keyboard } from "react-native";
import { useAtomValue } from "@effect/atom-react";

import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { useNewFrame } from "../../new-design/frame/new-frame-context";
import { serverEnvironment } from "../../state/server";
import { useThreadDevicePreviewCount } from "../../state/device";
import { useThreadServerBrowserTabCount } from "../../state/preview";
import { alertReadAloudError } from "../read-aloud/ReadAloudButton";
import { useOpenThreadDesign } from "../design/useOpenThreadDesign";
import { readAloudController } from "../read-aloud/playback";
import { useReadAloudSettings } from "../read-aloud/useReadAloudSettings";
import { useOpenThreadInspector } from "./thread-inspector-navigation";
import type { ThreadReply } from "./thread-read-aloud";
import { useThreadQueuedCount } from "./ThreadQueueControl";

// Stands in for the thread of a draft, whose previews are switched off.
const NO_THREAD = ThreadId.make("none");

export interface ThreadToolItems {
  readonly design: AppBarMenuItem | null;
  readonly devicePreview: AppBarMenuItem | null;
  readonly browser: AppBarMenuItem | null;
  readonly readAloud: AppBarMenuItem | null;
  readonly queue: AppBarMenuItem | null;
}

/** The chat tools whose availability depends on the thread's live state, as menu entries. */
export function useThreadToolItems(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: string;
  readonly draft: boolean;
  readonly reply: ThreadReply | null;
}): ThreadToolItems {
  const gt = useGT();
  const navigation = useNavigation();
  const openInspector = useOpenThreadInspector();
  const newFrame = useNewFrame();
  const settings = useReadAloudSettings();
  const speech = useSyncExternalStore(
    readAloudController.subscribe,
    readAloudController.getSnapshot,
  );
  const { environmentId, draft } = props;
  const threadId = draft || props.threadId === "" ? null : ThreadId.make(props.threadId);
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const devicePreviewCount = useThreadDevicePreviewCount({
    environmentId,
    threadId: threadId ?? NO_THREAD,
    enabled: threadId !== null && serverConfig?.settings.enableDeviceSupport === true,
  });
  const browserTabCount = useThreadServerBrowserTabCount({
    environmentId,
    threadId: threadId ?? NO_THREAD,
    enabled: threadId !== null && serverConfig?.environment.capabilities.serverBrowser === true,
  });
  const openDesign = useOpenThreadDesign(environmentId, threadId);
  const queuedCount = useThreadQueuedCount(threadId === null ? null : { environmentId, threadId });
  if (threadId === null) {
    return { design: null, devicePreview: null, browser: null, readAloud: null, queue: null };
  }
  const thread = { environmentId, threadId };

  const readAloudId =
    props.reply === null ? null : `${environmentId}:${threadId}:${props.reply.messageId}`;
  const readAloudAction =
    readAloudId === null ? "read" : readAloudButtonAction(speech, readAloudId);
  const reply = props.reply;

  return {
    design:
      openDesign === null
        ? null
        : {
            id: "tool-design",
            title: gt`Design`,
            icon: "pencil.and.ruler",
            onPress: () => {
              Keyboard.dismiss();
              openDesign();
            },
          },
    devicePreview:
      devicePreviewCount > 0
        ? {
            id: "tool-device-preview",
            title: gt`Device preview`,
            icon: "iphone",
            onPress: () => {
              Keyboard.dismiss();
              if (
                openInspector(thread, {
                  type: "device",
                  environmentId,
                  threadId,
                })
              )
                return;
              navigation.navigate(newFrame ? "ThreadDevices" : "ThreadDevicePreview", thread);
            },
          }
        : null,
    browser:
      browserTabCount > 0
        ? {
            id: "tool-browser",
            title: gt`Browser`,
            icon: "globe",
            onPress: () => {
              Keyboard.dismiss();
              navigation.navigate("ThreadBrowserPreview", thread);
            },
          }
        : null,
    readAloud:
      reply === null || readAloudId === null || settings.provider === "off"
        ? null
        : {
            id: "tool-read-aloud",
            title:
              readAloudAction === "cancel"
                ? gt`Cancel speech generation`
                : readAloudAction === "stop"
                  ? gt`Stop reading`
                  : readAloudAction === "resume"
                    ? gt`Resume reading`
                    : gt`Read aloud`,
            icon: "speaker.wave.2",
            selected: readAloudAction !== "read",
            onPress: () => {
              void readAloudController.toggle(readAloudId, reply.text, settings).then(() => {
                alertReadAloudError(readAloudId, gt`Could not read aloud`);
              });
            },
          },
    queue:
      queuedCount > 0
        ? {
            id: "tool-queue",
            title: gt`Queue`,
            icon: "list.number",
            subtitle: gt`${{ count: queuedCount }} queued`,
            onPress: () => {
              Keyboard.dismiss();
              navigation.navigate("ThreadQueue", thread);
            },
          }
        : null,
  };
}

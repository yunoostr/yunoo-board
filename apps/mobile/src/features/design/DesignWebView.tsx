import type { DesignElements } from "@yunoo/client-runtime/state/design";
import {
  decodeDesignPhoneNews,
  type DesignPhoneCommand,
  type DesignPhoneNews,
} from "@yunoo/shared/designPhone";
import * as designView from "@yunoo/mobile-design-view";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { WebView } from "react-native-webview";

import { uuidv4 } from "../../lib/uuid";
import { commandScript, drawingCommands, fileCommands } from "./design-commands";
import { designDocument } from "./design-document";

/** The page is started again when the system ends its process, this many times in a row. */
const MOST_ENDS = 3;
/** Files that come in at the same time. */
const AT_ONCE = 4;

export type DesignShown = Extract<DesignPhoneNews, { type: "shown" }>;
export type DesignPressed = Extract<DesignPhoneNews, { type: "pressed" }>;
/** What is outlined, and where the comments are. */
export type DesignMarks = Omit<Extract<DesignPhoneCommand, { type: "marks" }>, "type">;
/** Where to go. Another object each time, to go there again. */
export interface DesignPlace {
  readonly pageId: string | null;
  readonly screenId: string | null;
}

type DesignWebViewProps = {
  readonly elements: DesignElements;
  readonly place: DesignPlace;
  /** One screen at a time, as large as the phone. */
  readonly isTrying?: boolean;
  readonly marks?: DesignMarks;
  /** In base64, or null when it cannot be had for now. */
  readonly readFile: (asset: string) => Promise<string | null>;
  /** The server answers. Once it does again, the files that could not be had are read. */
  readonly canRead: boolean;
  readonly onShown: (shown: DesignShown) => void;
  readonly onPressed?: (pressed: DesignPressed) => void;
  readonly onMissingFiles?: (count: number) => void;
  /** Nothing can be shown any more. */
  readonly onFailed: () => void;
};

/**
 * The computer's own drawing of a design. All that is in the page comes from here, and it can go
 * nowhere: no address opens in it, and none is called from it.
 */
export function DesignWebView(props: DesignWebViewProps) {
  const [life, setLife] = useState(0);
  const ended = () => {
    if (life + 1 >= MOST_ENDS) props.onFailed();
    else setLife(life + 1);
  };
  return <DesignPage key={life} {...props} onEnded={ended} />;
}

function DesignPage({
  elements,
  place,
  isTrying = false,
  marks,
  readFile,
  canRead,
  onShown,
  onPressed,
  onMissingFiles,
  onFailed,
  onEnded,
}: DesignWebViewProps & { readonly onEnded: () => void }) {
  const webView = useRef<WebView>(null);
  const [html] = useState(() => designDocument(uuidv4(), designView));
  const [isStarted, setIsStarted] = useState(false);
  /** What the page was last told of the drawing. */
  const told = useRef<DesignElements | null>(null);
  const reading = useRef(new Set<string>());
  const missing = useRef(new Set<string>());

  const tell = (commands: ReadonlyArray<string>) => {
    for (const command of commands) webView.current?.injectJavaScript(commandScript(command));
  };
  const read = async (asset: string) => {
    reading.current.add(asset);
    const file = await readFile(asset).catch(() => null);
    reading.current.delete(asset);
    if (file === null) missing.current.add(asset);
    else {
      missing.current.delete(asset);
      tell(fileCommands(asset, file));
    }
  };
  const readAll = async (assets: ReadonlyArray<string>) => {
    const waiting = assets.filter((asset) => !reading.current.has(asset));
    await Effect.runPromise(
      Effect.forEach(waiting, (asset) => Effect.promise(() => read(asset)), {
        concurrency: AT_ONCE,
        discard: true,
      }),
    );
    onMissingFiles?.(missing.current.size);
  };

  const draw = useEffectEvent((next: DesignElements) => {
    tell(drawingCommands(told.current, next));
    told.current = next;
  });
  const say = useEffectEvent((command: DesignPhoneCommand) => tell([JSON.stringify(command)]));
  const readMissing = useEffectEvent(() => {
    if (missing.current.size > 0) void readAll([...missing.current]);
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the page is outside React, and is told where to go
  useEffect(() => {
    if (isStarted) say({ type: "show", ...place });
  }, [isStarted, place]);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the same, for how it shows a screen
  useEffect(() => {
    if (isStarted) say({ type: "try", isTrying });
  }, [isStarted, isTrying]);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the same, for what changed in the drawing
  useEffect(() => {
    if (isStarted) draw(elements);
  }, [isStarted, elements]);
  const marked = marks === undefined ? null : JSON.stringify({ type: "marks", ...marks });
  const mark = useEffectEvent((command: string) => tell([command]));
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the same, for what is outlined over it
  useEffect(() => {
    if (isStarted && marked !== null) mark(marked);
  }, [isStarted, marked]);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a server that answers again has the files that were missing
  useEffect(() => {
    if (canRead) readMissing();
  }, [canRead]);

  const hear = (message: string) => {
    const news = Option.getOrNull(decodeDesignPhoneNews(message));
    if (news === null) return;
    if (news.type === "started") setIsStarted(true);
    else if (news.type === "shown") onShown(news);
    else if (news.type === "pressed") onPressed?.(news);
    else if (news.type === "wants") {
      // Those of another page are asked for again when it is shown.
      missing.current.clear();
      void readAll(news.assets);
    } else if (news.type === "failed") {
      console.warn("[design] the drawing failed", news.reason);
      if (news.isOver) onFailed();
    }
  };

  return (
    <WebView<object>
      ref={webView}
      source={{ html }}
      // The library opens in the phone's browser what this list leaves out, so it leaves nothing out,
      // and the next line refuses every address.
      originWhitelist={["*"]}
      onShouldStartLoadWithRequest={({ url }) => url === "about:blank"}
      setSupportMultipleWindows={false}
      allowFileAccess={false}
      domStorageEnabled={false}
      cacheEnabled={false}
      scrollEnabled={false}
      bounces={false}
      overScrollMode="never"
      textZoom={100}
      contentInsetAdjustmentBehavior="never"
      dataDetectorTypes="none"
      allowsLinkPreview={false}
      webviewDebuggingEnabled={false}
      onContentProcessDidTerminate={onEnded}
      onRenderProcessGone={onEnded}
      onError={onFailed}
      onMessage={(event) => hear(event.nativeEvent.data)}
      style={{ flex: 1, backgroundColor: "transparent" }}
    />
  );
}

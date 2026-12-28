import { useAtomValue } from "@effect/atom-react";
import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import {
  type AwaitableThreadChoice,
  awaitableThreadChoices,
  queuedThreadLoopSentence,
} from "@yunoo/client-runtime/state/queued-thread";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import type { EnvironmentId, ThreadId } from "@yunoo/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Pressable, type ScrollViewInstance, type TextInputInstance, View } from "react-native";

import { ThreadDot } from "../../components/ThreadDot";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Notice } from "../../components/ui/Notice";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SearchField } from "../../components/ui/SearchField";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { SheetScrollView } from "../../components/ui/SheetScrollView";
import { cn } from "../../lib/cn";
import { useEnvironmentBots } from "../../state/bot-directory";
import { useProjects, useQuietThreadShell } from "../../state/entities";
import { environmentThreadShells, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { queuedThreadFailure } from "./queuedThreadFailure";

/** Past this many threads, the list gets a search field. */
const SEARCH_FROM = 8;

type QueuedThreadTarget = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };

function ChoiceRow(props: {
  readonly choice: AwaitableThreadChoice;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly separated: boolean;
  readonly onToggle: () => void;
}) {
  const { choice, checked } = props;
  const detail = [choice.place, choice.note].filter((text) => text !== null).join(" · ");
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={[choice.title, detail].filter(Boolean).join(", ")}
      accessibilityState={{ checked, disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onToggle}
      className={cn(
        "min-h-14 flex-row items-center gap-3 px-4 py-3 active:bg-subtle",
        props.separated && "border-t border-border-subtle",
      )}
    >
      <View className="size-[18px] shrink-0">
        {choice.state === null ? null : <ThreadDot state={choice.state} size={18} />}
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <Text numberOfLines={2} className="text-base text-foreground">
          {choice.title}
        </Text>
        {detail === "" ? null : (
          <Text numberOfLines={1} className="text-sm text-foreground-muted">
            {detail}
          </Text>
        )}
      </View>
      <SymbolView
        name={checked ? "checkmark.circle.fill" : "circle"}
        size={22}
        tintColorClassName={checked ? "accent-primary" : "accent-icon-subtle"}
        type="monochrome"
      />
    </Pressable>
  );
}

function QueuedThreadChoices(props: {
  readonly thread: EnvironmentThreadShell;
  readonly onClose: () => void;
}) {
  const { thread, onClose } = props;
  const gt = useGT();
  const messages = useMessages();
  const threads = useAtomValue(environmentThreadShells.quietThreadShellsAtom);
  const projects = useProjects();
  const bots = useEnvironmentBots(thread.environmentId);
  const updateQueue = useAtomCommand(threadEnvironment.updateQueue, { reportFailure: false });
  // What was chosen when it opened stays first in the list, so no row moves under the finger.
  const [opened] = useState(thread);
  const [chosen, setChosen] = useState<ReadonlySet<ThreadId>>(
    () => new Set(thread.source.queue?.waitsFor.map((link) => link.threadId)),
  );
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Two taps can land before a re-render; this guard is synchronous.
  const inFlight = useRef(false);
  const searchRef = useRef<TextInputInstance>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);

  const choices = awaitableThreadChoices(opened, threads, bots, projects, messages);
  const needle = query.trim().toLocaleLowerCase();
  const shown = choices.filter(({ title, place }) =>
    `${title} ${place ?? ""}`.toLocaleLowerCase().includes(needle),
  );

  const refuse = (reason: string) => {
    setError(reason);
    // It stands above the list, which may be scrolled away from it.
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  };
  const save = async () => {
    if (inFlight.current) return;
    const loop = queuedThreadLoopSentence(thread, [...chosen], threads, messages);
    if (loop !== null) return refuse(loop);
    inFlight.current = true;
    setSaving(true);
    setError(null);
    const result = await updateQueue({
      environmentId: thread.environmentId,
      input: { threadId: thread.id, waitsFor: [...chosen] },
    });
    inFlight.current = false;
    setSaving(false);
    const failure = queuedThreadFailure(result, messages);
    if (failure === null) onClose();
    else refuse(failure.text);
  };
  const toggle = (threadId: ThreadId) => {
    setError(null);
    setChosen((current) => {
      const next = new Set(current);
      if (!next.delete(threadId)) next.add(threadId);
      return next;
    });
  };

  return (
    <>
      <SheetHeader
        title={gt`This thread starts after`}
        onCancel={onClose}
        dismissDisabled={saving}
        confirm={{
          label:
            thread.source.queue?.hold.type === "removed" ? gt`Put back in the queue` : gt`Save`,
          loading: saving,
          onPress: () => void save(),
        }}
      />
      <ScreenContent>
        <SheetScrollView
          ref={scrollRef}
          className="flex-1"
          contentContainerClassName="gap-4 px-5 pt-4"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets
        >
          {error === null ? null : <Notice tone="danger" message={error} />}
          <Text className="text-sm text-foreground-secondary">
            {chosen.size === 0
              ? gt`With no thread chosen, it starts as soon as a place is free.`
              : gt`It starts by itself once they are all done: pull request merged or, without one, thread settled.`}
          </Text>
          {/* Return only closes the keyboard: it must not save the choice. */}
          {choices.length > SEARCH_FROM ? (
            <View className="flex-row">
              <SearchField
                autoFocus={false}
                inputRef={searchRef}
                accessibilityLabel={gt`Search threads`}
                clearAccessibilityLabel={gt`Clear search`}
                placeholder={gt`Search threads`}
                value={query}
                onChangeText={setQuery}
              />
            </View>
          ) : null}
          {shown.length === 0 ? (
            <Text className="py-4 text-center text-sm text-foreground-muted">
              {choices.length === 0
                ? gt`There is no other thread to wait for.`
                : gt`No thread matches.`}
            </Text>
          ) : (
            <View className="overflow-hidden rounded-3xl bg-grouped-card">
              {shown.map((choice, index) => (
                <ChoiceRow
                  key={choice.threadId}
                  choice={choice}
                  checked={chosen.has(choice.threadId)}
                  disabled={saving}
                  separated={index > 0}
                  onToggle={() => toggle(choice.threadId)}
                />
              ))}
            </View>
          )}
        </SheetScrollView>
      </ScreenContent>
    </>
  );
}

/** Chooses the threads a queued one starts after. Saving puts a removed one back in the queue. */
export function QueuedThreadSheet({ route }: StaticScreenProps<QueuedThreadTarget>) {
  const navigation = useNavigation();
  const thread = useQuietThreadShell(route.params);
  const queued = thread?.source.queue != null;
  // Saving and the thread's start can both close it; a second goBack would pop the thread's screen.
  const closed = useRef(false);
  const close = () => {
    if (closed.current || !navigation.isFocused()) return;
    closed.current = true;
    navigation.goBack();
  };
  const closeOnceStarted = useEffectEvent(close);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- pops the navigator once the server starts or deletes the thread
  useEffect(() => {
    if (!queued) closeOnceStarted();
  }, [queued]);
  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      {thread !== null && queued ? <QueuedThreadChoices thread={thread} onClose={close} /> : null}
    </View>
  );
}

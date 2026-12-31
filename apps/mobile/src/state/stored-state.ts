import { Atom } from "effect/reactivity";
import { AppState } from "react-native";

import { writeFileAtomically } from "../lib/atomic-file";
import { SerializedAsyncQueue } from "../lib/serialized-async-queue";
import { appAtomRegistry } from "./atom-registry";

const PERSIST_DELAY_MS = 200;
const DIRECTORY = "conversations";

/**
 * A state this phone keeps in a file of its own, for the next launch. It can be read and changed at
 * once: what changed before the file was read is applied to it again.
 */
export function createStoredState<State>(input: {
  readonly fileName: string;
  readonly empty: State;
  /** Throws on a file it cannot read, which then counts as empty. */
  readonly decode: (stored: string) => State;
}) {
  const { fileName, empty } = input;
  const atom = Atom.make(empty).pipe(Atom.keepAlive, Atom.withLabel(`mobile:stored:${fileName}`));
  const writes = new SerializedAsyncQueue();
  let early: Array<(state: State) => State> = [];
  let waiting: Array<() => void> = [];
  let loaded = false;
  let loading: Promise<void> | null = null;
  let saved = empty;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const runWaiting = () => {
    const ready = waiting;
    waiting = [];
    for (const run of ready) run();
  };
  const openFile = async () => {
    const { Directory, File, Paths } = await import("expo-file-system");
    const directory = new Directory(Paths.document, DIRECTORY);
    directory.create({ idempotent: true, intermediates: true });
    return new File(directory, fileName);
  };
  const decode = (text: string) => {
    try {
      return input.decode(text);
    } catch (cause) {
      console.warn(`[${fileName}] unreadable, starting anew`, cause);
      return empty;
    }
  };

  const persist = async (): Promise<void> => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    await load();
    // The file could not be read: writing now would erase what it has.
    if (!loaded) return;
    await writes.run(async () => {
      const state = appAtomRegistry.get(atom);
      if (state === saved) return;
      await writeFileAtomically(await openFile(), JSON.stringify(state));
      saved = state;
    });
  };
  const save = () =>
    void persist().catch((cause) => console.warn(`[${fileName}] could not be saved`, cause));

  const load = (): Promise<void> => {
    loading ??= (async () => {
      const file = await openFile();
      const stored = file.exists ? decode(await file.text()) : empty;
      saved = stored;
      loaded = true;
      appAtomRegistry.set(
        atom,
        early.reduce((state, change) => change(state), stored),
      );
      early = [];
      runWaiting();
      AppState.addEventListener("change", (phase) => {
        if (phase !== "active") save();
      });
      if (appAtomRegistry.get(atom) !== saved) save();
    })().catch((cause) => {
      loading = null;
      console.warn(`[${fileName}] could not be read`, cause);
      // What waits works on what this launch has.
      runWaiting();
    });
    return loading;
  };

  return {
    atom,
    load,
    persist,
    get: () => appAtomRegistry.get(atom),
    update: (change: (state: State) => State) => {
      if (!loaded) {
        early.push(change);
        void load();
      }
      const before = appAtomRegistry.get(atom);
      const after = change(before);
      if (after === before) return;
      appAtomRegistry.set(atom, after);
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(save, PERSIST_DELAY_MS);
    },
    /** Runs once the file was read, or could not be: at once when it already was. */
    whenLoaded: (run: () => void) => {
      if (loaded) return run();
      waiting.push(run);
      void load();
    },
  };
}

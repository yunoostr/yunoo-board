// @effect-diagnostics nodeBuiltinImport:off -- an inode read as a number loses its last digits.
import * as NodeFSP from "node:fs/promises";

import { AutomationId, AutomationStorageError } from "@yunoo/contracts";
import { writeFileStringAtomically } from "@yunoo/shared/atomicWrite";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";

const DoorState = Schema.Struct({
  /**
   * Every address open in the database, and for a moment one about to be. Each with whether its
   * owner agreed that its calls need no signature, which an older backup can bring back too.
   */
  open: Schema.Array(Schema.Struct({ id: AutomationId, allowsUnsigned: Schema.Boolean })),
  /** The port services were given. */
  servePort: Schema.NullOr(Schema.Int),
  /** What holds the door open, which a server that died with its guard leaves behind. */
  process: Schema.NullOr(Schema.Struct({ pid: Schema.Int, identity: Schema.String })),
});
type DoorState = typeof DoorState.Type;

/** The folder it was written in. A copy has another path, or on another machine another inode. */
const Home = Schema.Struct({
  path: Schema.String,
  inode: Schema.String,
  /** When the folder was made, where the system says it. */
  born: Schema.NullOr(Schema.String),
});

const Written = Schema.fromJsonString(Schema.Struct({ home: Home, door: DoorState }));
const decode = Schema.decodeUnknownOption(Written);
const encode = Schema.encodeEffect(Written);

const SHUT: DoorState = { open: [], servePort: null, process: null };

/**
 * What belongs to this server and not to its database, which people copy and put back: a copy must
 * neither end the door of the first server nor open one. So it is in a file beside the database,
 * which counts only in the folder where it was written.
 */
export const makeDoorLedger = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const filePath = path.join(stateDir, "public-door.json");
  const lock = yield* Semaphore.make(1);
  let state = SHUT;

  const readHome = Effect.gen(function* () {
    const real = yield* fileSystem.realPath(stateDir);
    const { ino, birthtimeNs, ctimeNs } = yield* Effect.tryPromise({
      try: () => NodeFSP.stat(real, { bigint: true }),
      catch: (cause) => new AutomationStorageError({ operation: "read", cause }),
    });
    // Where the system does not keep it, it is zero or the last change, which moves.
    const isKnown = birthtimeNs > 0n && birthtimeNs !== ctimeNs;
    return { path: real, inode: `${ino}`, born: isKnown ? `${birthtimeNs}` : null };
  });

  return {
    /** What was last written, or nothing until `load`. */
    get state() {
      return state;
    },
    /** Reads what the last server here wrote. One from elsewhere, or that is damaged, says nothing. */
    load: Effect.gen(function* () {
      const text = yield* fileSystem.readFileString(filePath).pipe(
        Effect.catchIf(
          (error) => error.reason._tag === "NotFound",
          () => Effect.succeed(""),
        ),
      );
      const written = Option.getOrUndefined(decode(text));
      if (written === undefined) return;
      const home = yield* readHome;
      const { path: at, inode, born } = written.home;
      const isHere =
        at === home.path &&
        inode === home.inode &&
        (born === null || home.born === null || born === home.born);
      if (isHere) state = written.door;
    }),
    /** Written before it counts, so what depends on it waits for this. */
    update: Effect.fn("DoorLedger.update")(
      function* (change: Partial<DoorState>) {
        const next = { ...state, ...change };
        if (Equal.equals(next, state)) return;
        const contents = yield* encode({ home: yield* readHome, door: next });
        yield* writeFileStringAtomically({ filePath, contents });
        state = next;
      },
      Effect.uninterruptible,
      lock.withPermits(1),
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
    ),
  };
});

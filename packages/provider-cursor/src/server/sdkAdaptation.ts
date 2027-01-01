// @effect-diagnostics nodeBuiltinImport:off -- The SDK loads synchronously, outside an Effect runtime.
/**
 * Our changes to the CommonJS build of `@cursor/sdk`, made in memory as Node loads it. The package
 * is proprietary: keep only our code here, and short anchors. To change version: the test file.
 */
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as Schema from "effect/Schema";

/** Puts `code` between `before` and `after`, which must sit side by side exactly once. */
interface Insertion {
  readonly before: string;
  readonly after: string;
  readonly code: string;
}

interface Adaptation {
  /** SHA-256 of the file as published. */
  readonly published: string;
  /** SHA-256 of the file with our insertions. */
  readonly adapted: string;
  readonly insertions: ReadonlyArray<Insertion>;
}

// `i`, `xF` and `PF` are the SDK's own path module, path normalizer and realpath.
const PARENT_RULES = `function __yunooParentRules(roots) {
  const windows = process.platform === "win32";
  const parents = new Map();
  const addParents = (root) => {
    for (let dir = i.dirname(root); dir !== root; root = dir, dir = i.dirname(root)) {
      parents.set(xF(dir, windows), dir);
    }
  };
  roots.forEach(root => addParents(i.resolve(root)));
  const ready = Promise.all(roots.map(root => PF(root, windows))).then(resolved => {
    resolved.forEach(root => { if (root) addParents(i.resolve(root)); });
  });
  return async (file) => {
    await ready;
    const path = xF(i.resolve(file), windows);
    for (const [parent, directory] of parents) {
      const prefix = parent + "/";
      if (!path.startsWith(prefix)) continue;
      const rule = path.slice(prefix.length);
      if (rule !== "AGENTS.md" && rule !== "CLAUDE.md" && rule !== "CLAUDE.local.md" &&
          !rule.startsWith(".cursor/rules/")) continue;
      // Resolve the ancestor directory, then require the file to stay at its declared location.
      const [actual, ancestor] = await Promise.all([PF(file, windows), PF(directory, windows)]);
      return ancestor !== undefined && actual === ancestor + "/" + rule;
    }
    return false;
  };
}
`;

const offerBackgroundShell = (shell: string) =>
  `const __yunoob=globalThis[Symbol.for("@cursor/sdk.backgroundShell")];if(typeof __yunoob==="function")try{__yunoob({conversationId:e.conversationId,toolCallId:e.toolCallId,command:e.command,description:e.description,shell:${shell}})===!0&&(${shell}.__yunookept=!0)}catch{}`;

const SPARSE_PLUGIN_CLONES = ",sparsePluginClones:!0";

export const CURSOR_SDK_ADAPTATIONS: Readonly<Record<string, Adaptation>> = {
  "index.js": {
    published: "37154476cf85a93b551652be873dd309a490ff098b419165f09fbef71708407f",
    adapted: "3ae47f093ac78b03324f26721c1335a94e5e1b65d8b83b1b706b0b4ac76ea3bb",
    insertions: [
      // A run saved before 1.5.4 has no resume metadata: resume it from its latest checkpoint.
      {
        before: "(r?.resume);if(",
        after: "void 0===r||",
        code: "r&&r.resume==null&&r.latestCheckpointRef&&r.latestCheckpointRef.blobId!==r.startCheckpointRef?.blobId)return await this.sendImpl({resume:!0},{...t,local:t.local&&{...t.local,force:void 0}},()=>{},r.turnNumber);if(",
      },
      // A model missing from a cached list refreshes the list once.
      {
        before: "(r)?.trim()",
        after: ";return async function(t,r={})",
        code: ",__yunooread={cached:false}",
      },
      { before: "ForLocalValidation(n,e,t", after: "):void 0", code: ",__yunooread" },
      { before: "ForLocalValidation(t,r,e=!1", after: "){", code: ",__yunooread" },
      {
        before: "c=a.models;if(",
        after: "void 0===c)",
        code: "!e)__yunooread.cached=void 0!==c;if(",
      },
      {
        before: "void 0!==a.refresh||",
        after: "l<a.retryAtMs",
        code: "!(e&&__yunooread.cached&&a.failures===0)&&",
      },
    ],
  },
  "977.js": {
    published: "eb0be7c5923a00911e69aa276cf74c36572c97716d231cab6f5102bb933178d3",
    adapted: "e8f285db2b3a30d5535294e4e39fe1d35248a0513f6fa55c44ded588120a369d",
    insertions: [
      // Rules in the workspace's parent directories.
      {
        before: "{allowedRoots:n?i:[],excludedRoots:[]",
        after: "}",
        code: ",allowParentRules:e.includeParentRules!==false",
      },
      { before: "getAllCursorRules:c}}", after: "function SF(e){", code: PARENT_RULES },
      {
        before: "function SF(e){",
        after: "const t=",
        code: "const parentRules=e.allowParentRules?__yunooParentRules(e.allowedRoots):null;",
      },
      { before: "CF(n,e)))&&", after: "o.some((e=>CF(n,e)))", code: "(" },
      {
        before: "&&o.some((e=>CF(n,e)))",
        after: "}}",
        code: "||!!(parentRules&&await parentRules(e.fullPath)))",
      },
      // Sparse clones of marketplace plugins.
      {
        before: '("account"),sparseDirectClones:!0',
        after: "}",
        code: SPARSE_PLUGIN_CLONES,
      },
      {
        before: '("project"),sparseDirectClones:!0',
        after: "}",
        code: SPARSE_PLUGIN_CLONES,
      },
      // Startup phases.
      {
        before: "(e[r]=t[r])}",
        after: "async function PD(",
        code: 'const __yunoophase=e=>{try{globalThis[Symbol.for("@cursor/sdk.startupPhase")]?.(e)}catch{}};',
      },
      {
        before: "try{",
        after: "n.config=e.config?",
        code: '(e.plugins||e.pluginBootstrap)&&__yunoophase("plugins");',
      },
      { before: "n.mcpLease=", after: "e.mcp?", code: '(e.mcp&&__yunoophase("mcp"),' },
      { before: "n.mcpLease=e.mcp", after: "?", code: ")" },
      { before: "n.hooksRuntime=", after: "e.hooks?", code: '(e.hooks&&__yunoophase("hooks"),' },
      { before: "n.hooksRuntime=e.hooks", after: "?", code: ")" },
      {
        before: "void 0,",
        after: "e.localExtensibility?.prepare",
        code: '(e.localExtensibility&&__yunoophase("skills"),',
      },
      { before: "?.prepareLocalExtensibility", after: "&&await ", code: ")" },
      { before: "ED(n,e)}", after: "return n}", code: '__yunoophase("connecting");' },
      // Background shells the host keeps past the run.
      {
        before: "o=performance.now();",
        after: "return this.runningShells.set(r.id,r)",
        code: offerBackgroundShell("r"),
      },
      {
        before: "factory.adopt(e);",
        after: "return this.runningShells",
        code: offerBackgroundShell("t"),
      },
      {
        before: "[e,t]of this.runningShells)t.",
        after: "dispose()",
        code: "__yunookept||t.",
      },
    ],
  },
};

const sha256 = (text: string) => NodeCrypto.createHash("sha256").update(text).digest("hex");

export class CursorSdkUnsupportedError extends Schema.TaggedError<CursorSdkUnsupportedError>()(
  "CursorSdkUnsupportedError",
  { detail: Schema.String },
) {
  override get message(): string {
    return this.detail;
  }
}

export const isCursorSdkUnsupportedError = Schema.is(CursorSdkUnsupportedError);

const decodeManifest = Schema.decodeSync(
  Schema.fromJsonString(Schema.Struct({ version: Schema.String })),
);

function unsupported(directory: string, file: string) {
  let version = "unknown version";
  try {
    const manifest = NodeFS.readFileSync(NodePath.join(directory, "../../package.json"), "utf8");
    ({ version } = decodeManifest(manifest));
  } catch {
    // The file's own name still says what is wrong.
  }
  return new CursorSdkUnsupportedError({
    detail: `Grok Build cannot run: Yunoo does not recognize its package (@cursor/sdk ${version}, ${file}). Reinstall or update Yunoo. Other agents still work.`,
  });
}

/** Undefined when Yunoo does not know this content, so it cannot tell where its code goes. */
export function adaptCursorSdkFile(file: string, source: string): string | undefined {
  const adaptation = CURSOR_SDK_ADAPTATIONS[file];
  if (adaptation === undefined) return undefined;
  const hash = sha256(source);
  // Another copy of this module may have adapted it already.
  if (hash === adaptation.adapted) return source;
  return hash === adaptation.published
    ? insertIntoCursorSdk(source, adaptation.insertions)
    : undefined;
}

export function insertIntoCursorSdk(source: string, insertions: ReadonlyArray<Insertion>): string {
  const placed = insertions
    .map(({ before, after, code }) => {
      const index = source.indexOf(before + after);
      if (index === -1 || source.includes(before + after, index + 1)) {
        throw new Error(
          `${index === -1 ? "No" : "More than one"} place for an insertion: ${before}${after}`,
        );
      }
      return { at: index + before.length, code };
    })
    .toSorted((left, right) => left.at - right.at);
  let result = "";
  let from = 0;
  for (const { at, code } of placed) {
    result += source.slice(from, at) + code;
    from = at;
  }
  return result + source.slice(from);
}

const adaptedEntries = new Set<string>();

/**
 * Adapts the SDK whose entry is at `entry`. The hook stays registered: the SDK loads its larger
 * chunk only once an agent starts.
 */
export function adaptCursorSdkOnLoad(entry: string): void {
  if (adaptedEntries.has(entry)) return;
  const directory = NodePath.dirname(entry);
  // Another build of the SDK would run without our changes and without a word.
  if (!entry.endsWith(NodePath.join("dist", "cjs", "index.js"))) {
    throw unsupported(directory, NodePath.basename(entry));
  }
  const files = new Map(
    Object.keys(CURSOR_SDK_ADAPTATIONS).map((file) => {
      const path = NodePath.join(directory, file);
      return [NodeURL.pathToFileURL(path).href, { file, path }];
    }),
  );
  NodeModule.registerHooks({
    load(url, context, next) {
      const loaded = next(url, context);
      const target = files.get(url);
      if (target === undefined) return loaded;
      const source = adaptCursorSdkFile(
        target.file,
        typeof loaded.source === "string"
          ? loaded.source
          : NodeFS.readFileSync(target.path, "utf8"),
      );
      if (source === undefined) throw unsupported(directory, target.file);
      return { ...loaded, source };
    },
  });
  adaptedEntries.add(entry);
}

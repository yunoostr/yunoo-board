import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

/**
 * What each declaration of the app leads to, read from its source: the declarations it uses, the
 * RPCs it names and the pages it opens. It reads names, not values, so it holds every branch of
 * the code to be possible.
 */

const MOBILE = __dirname;
const RUNTIME = NodePath.resolve(MOBILE, "../../../packages/client-runtime/src");
const STACK = NodePath.join(MOBILE, "Stack.tsx");
const EXTENSIONS = [".ios", ".native", ""].flatMap((platform) => [
  `${platform}.ts`,
  `${platform}.tsx`,
]);

type SyntaxValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | SyntaxNode
  | ReadonlyArray<SyntaxValue>;

interface SyntaxNode {
  readonly type: string;
  readonly [field: string]: SyntaxValue;
}

interface ImportedName {
  readonly file: string | null;
  readonly name: string;
}

interface SourceModule {
  readonly imports: Map<string, ImportedName>;
  readonly declarations: Map<string, SyntaxNode>;
  readonly reexports: Map<string, ImportedName>;
  readonly stars: Array<string | null>;
}

interface Reference {
  readonly name: string;
  readonly member: string | null;
}

export interface Declaration {
  readonly file: string;
  readonly name: string;
  readonly member: string | null;
}

interface Leads {
  readonly rpcs: Set<string>;
  readonly pages: Set<string>;
  /** Of these pages, those it writes down as data, such as the rows of a list. */
  readonly listedPages: Set<string>;
  /** The pages it names when it asks what the demo hides. */
  readonly pagesAsked: Set<string>;
  /** It asks for each page it lists. */
  asksForListed: boolean;
  /** The RPCs it names when it asks what the demo answers. */
  readonly rpcsAsked: Set<string>;
  readonly next: Declaration[];
  /** The commands whose permission is read. */
  readonly permissions: Declaration[];
  /** A command: it runs on a press, and a button for it asks its permission first. */
  isCommand: boolean;
}

const babel: {
  parseSync: (
    source: string,
    options: {
      readonly filename: string;
      readonly babelrc: false;
      readonly configFile: false;
      readonly parserOpts: { readonly plugins: ReadonlyArray<string> };
    },
  ) => { readonly program: SyntaxNode };
} = NodeModule.createRequire(NodePath.join(MOBILE, "../package.json"))("@babel/core");

/** `navigation.navigate("Page")`, `StackActions.replace("Page")`. */
const OPENS_PAGE = /^(navigate|push|replace|popTo)$/;
/** `isHiddenInDemo`, and what `useHiddenInDemo` returns, called at once or by its usual name. */
const ASKS_PAGE = /^(isHiddenInDemo|hiddenInDemo|useHiddenInDemo)$/;

const isNode = (value: SyntaxValue): value is SyntaxNode =>
  typeof value === "object" && value !== null && !Array.isArray(value) && "type" in value;
const nodes = (value: SyntaxValue): ReadonlyArray<SyntaxNode> =>
  Array.isArray(value) ? value.filter(isNode) : isNode(value) ? [value] : [];
const child = (node: SyntaxNode, field: string) => nodes(node[field])[0];
const text = (value: SyntaxValue) => (typeof value === "string" ? value : "");
const nameOf = (node: SyntaxNode | undefined) => text(node?.name) || text(node?.value);

/** The name of a declaration as the lists of `demoScreens.test.ts` write it. */
export const labelOf = ({ file, name, member }: Declaration) =>
  `${NodePath.basename(file).replace(/\.tsx?$/, "")}:${name}${member === null ? "" : `.${member}`}`;

function sourceFiles(directory: string): string[] {
  return NodeFS.readdirSync(directory, { recursive: true })
    .map((file) => NodePath.join(directory, String(file)))
    .filter(
      (file) =>
        /\.tsx?$/.test(file) &&
        !/\.test\.|\.d\.ts$|test-support|test-fixtures|\.android\./.test(file) &&
        !/\/(node_modules|demo|development|showcase)\//.test(file),
    );
}

/** Every name a pattern binds: `{ a, b: [c] }` binds `a` and `c`. */
function boundNames(pattern: SyntaxNode | undefined): string[] {
  switch (pattern?.type) {
    case "Identifier":
      return [nameOf(pattern)];
    case "ObjectPattern":
      return nodes(pattern.properties).flatMap((property) =>
        boundNames(child(property, property.type === "RestElement" ? "argument" : "value")),
      );
    case "ArrayPattern":
      return nodes(pattern.elements).flatMap(boundNames);
    case "AssignmentPattern":
      return boundNames(child(pattern, "left"));
    case "RestElement":
      return boundNames(child(pattern, "argument"));
    default:
      return [];
  }
}

const SKIPPED_FIELDS = new Set([
  "id",
  "loc",
  "extra",
  "leadingComments",
  "innerComments",
  "trailingComments",
  "typeAnnotation",
  "typeParameters",
  "typeArguments",
  "returnType",
  "superTypeParameters",
  "implements",
]);
const children = (node: SyntaxNode) =>
  Object.keys(node).flatMap((field) => (SKIPPED_FIELDS.has(field) ? [] : nodes(node[field])));
const isTypeOnly = (node: SyntaxNode) =>
  node.type === "TypeAnnotation" ||
  (node.type.startsWith("TS") &&
    !/^TS(As|NonNull|Satisfies|Instantiation|TypeAssertion)/.test(node.type));

function everyNode(node: SyntaxNode, visit: (node: SyntaxNode) => void) {
  visit(node);
  for (const inner of children(node)) everyNode(inner, visit);
}

const noLeads = (): Leads => ({
  rpcs: new Set(),
  pages: new Set(),
  listedPages: new Set(),
  pagesAsked: new Set(),
  asksForListed: false,
  rpcsAsked: new Set(),
  next: [],
  permissions: [],
  isCommand: false,
});

function addLeads(to: Leads, from: Leads) {
  for (const rpc of from.rpcs) to.rpcs.add(rpc);
  for (const page of from.pages) to.pages.add(page);
  for (const page of from.listedPages) to.listedPages.add(page);
  for (const page of from.pagesAsked) to.pagesAsked.add(page);
  for (const rpc of from.rpcsAsked) to.rpcsAsked.add(rpc);
  to.asksForListed ||= from.asksForListed;
  to.next.push(...from.next);
  to.permissions.push(...from.permissions);
}

export function readScreenGraph() {
  const files = [...sourceFiles(MOBILE), ...sourceFiles(RUNTIME)];
  const known = new Set(files);
  const runtimeExports: Record<string, string | { readonly types?: string; import?: string }> =
    JSON.parse(NodeFS.readFileSync(NodePath.join(RUNTIME, "../package.json"), "utf8")).exports;

  function resolve(from: string, specifier: string): string | null {
    if (specifier.startsWith("@yunoo/client-runtime")) {
      const entry = runtimeExports[`.${specifier.slice("@yunoo/client-runtime".length)}`];
      const path = typeof entry === "object" ? (entry.types ?? entry.import) : entry;
      return path === undefined ? null : NodePath.resolve(RUNTIME, "..", path);
    }
    if (!specifier.startsWith(".")) return null;
    const base = NodePath.resolve(NodePath.dirname(from), specifier);
    return (
      [
        base,
        ...EXTENSIONS.map((end) => base + end),
        ...EXTENSIONS.map((end) => `${base}/index${end}`),
      ].find((file) => known.has(file)) ?? null
    );
  }

  function parse(file: string): SourceModule {
    const { program } = babel.parseSync(NodeFS.readFileSync(file, "utf8"), {
      filename: file,
      babelrc: false,
      configFile: false,
      parserOpts: { plugins: file.endsWith("x") ? ["typescript", "jsx"] : ["typescript"] },
    });
    const found: SourceModule = {
      imports: new Map(),
      declarations: new Map(),
      reexports: new Map(),
      stars: [],
    };
    const declare = (node: SyntaxNode | undefined) => {
      if (node?.type === "FunctionDeclaration" || node?.type === "ClassDeclaration") {
        found.declarations.set(nameOf(child(node, "id")), node);
      }
      if (node?.type !== "VariableDeclaration") return;
      for (const variable of nodes(node.declarations)) {
        for (const name of boundNames(child(variable, "id"))) {
          found.declarations.set(name, child(variable, "init") ?? variable);
        }
      }
    };
    for (const statement of nodes(program.body)) {
      const source = child(statement, "source");
      const target = source === undefined ? file : resolve(file, text(source.value));
      switch (statement.type) {
        case "ImportDeclaration":
          if (statement.importKind === "type") break;
          for (const specifier of nodes(statement.specifiers)) {
            if (specifier.importKind === "type") continue;
            const imported =
              specifier.type === "ImportSpecifier"
                ? nameOf(child(specifier, "imported"))
                : specifier.type === "ImportDefaultSpecifier"
                  ? "default"
                  : "*";
            found.imports.set(nameOf(child(specifier, "local")), { file: target, name: imported });
          }
          break;
        case "ExportNamedDeclaration":
          declare(child(statement, "declaration"));
          for (const specifier of nodes(statement.specifiers)) {
            const exported = nameOf(child(specifier, "exported"));
            const local = nameOf(child(specifier, "local")) || "*";
            if (source !== undefined || exported !== local) {
              found.reexports.set(exported, { file: target, name: local });
            }
          }
          break;
        case "ExportAllDeclaration":
          found.stars.push(target);
          break;
        case "ExportDefaultDeclaration": {
          const declaration = child(statement, "declaration");
          declare(declaration);
          if (declaration !== undefined) found.declarations.set("default", declaration);
          break;
        }
        default:
          declare(statement);
      }
    }
    return found;
  }

  const modules = new Map(files.map((file) => [file, parse(file)] as const));

  /** Where a name a module exports is declared. */
  function find(file: string | null, name: string, seen = new Set<string>()): Declaration | null {
    const found = file === null ? undefined : modules.get(file);
    if (file === null || found === undefined || seen.has(`${file}#${name}`)) return null;
    seen.add(`${file}#${name}`);
    if (found.declarations.has(name)) return { file, name, member: null };
    const forwarded = found.reexports.get(name) ?? found.imports.get(name);
    if (forwarded !== undefined) {
      return forwarded.name === "*" ? null : find(forwarded.file, forwarded.name, seen);
    }
    for (const star of found.stars) {
      const declaration = find(star, name, seen);
      if (declaration !== null) return declaration;
    }
    return null;
  }

  /** The screen each page of the stack shows. */
  const screens = new Map<string, string>();
  const readScreens = (config: SyntaxNode) => {
    for (const property of nodes(config.properties)) {
      const value = child(property, "value");
      if (property.type === "SpreadElement") {
        const spread = modules.get(STACK)!.declarations.get(nameOf(child(property, "argument")));
        if (spread?.type === "ObjectExpression") readScreens(spread);
      } else if (
        value?.type === "CallExpression" &&
        nameOf(child(value, "callee")) === "createNativeStackScreen"
      ) {
        const screen = nodes(child(value, "arguments")?.properties).find(
          (option) => nameOf(child(option, "key")) === "screen",
        );
        if (screen !== undefined) {
          screens.set(nameOf(child(property, "key")), nameOf(child(screen, "value")));
        }
      }
    }
  };
  for (const declaration of modules.get(STACK)!.declarations.values()) {
    everyNode(declaration, (node) => {
      const value = child(node, "value");
      if (
        node.type === "ObjectProperty" &&
        nameOf(child(node, "key")) === "screens" &&
        value?.type === "ObjectExpression"
      ) {
        readScreens(value);
      }
    });
  }

  function declarationOf(file: string, { name, member }: Reference): Declaration | null {
    const scope = modules.get(file)!;
    if (scope.declarations.has(name)) return { file, name, member };
    const imported = scope.imports.get(name);
    if (imported === undefined) return null;
    if (imported.name === "*") return member === null ? null : find(imported.file, member);
    const declaration = find(imported.file, imported.name);
    return declaration === null ? null : { ...declaration, member };
  }

  function usesOf(file: string, root: SyntaxNode): Leads {
    const uses = noLeads();
    const refer = (to: Declaration[], reference: Reference) => {
      const declaration = declarationOf(file, reference);
      if (declaration !== null) to.push(declaration);
    };
    const scope = modules.get(file)!;
    const isGlobal = (name: string, bound: ReadonlySet<string>) =>
      !bound.has(name) && (scope.imports.has(name) || scope.declarations.has(name));

    const visit = (node: SyntaxNode, bound: ReadonlySet<string>): void => {
      if (isTypeOnly(node)) return;
      const visitAll = (inner: ReadonlyArray<SyntaxNode | undefined>, names = bound) => {
        for (const each of inner) if (each !== undefined) visit(each, names);
      };
      switch (node.type) {
        case "MemberExpression":
        case "OptionalMemberExpression":
        case "JSXMemberExpression": {
          const object = child(node, "object")!;
          const member = node.computed === true ? null : nameOf(child(node, "property"));
          const computed = node.computed === true ? [child(node, "property")] : [];
          const owner = child(object, "object");
          if (
            member === "permissionAtom" &&
            owner?.type === "Identifier" &&
            isGlobal(nameOf(owner), bound)
          ) {
            refer(uses.permissions, {
              name: nameOf(owner),
              member: nameOf(child(object, "property")),
            });
            return;
          }
          const isName = object.type === "Identifier" || object.type === "JSXIdentifier";
          if (isName && /^(ORCHESTRATION_V2_)?WS_METHODS$/.test(nameOf(object))) {
            if (member !== null) uses.rpcs.add(member);
            return;
          }
          if (isName && isGlobal(nameOf(object), bound)) {
            refer(uses.next, { name: nameOf(object), member });
            visitAll(computed);
            return;
          }
          visitAll([object, ...computed]);
          return;
        }
        case "CallExpression":
        case "OptionalCallExpression": {
          const callee = child(node, "callee");
          const called = nameOf(callee) || nameOf(child(callee ?? node, "property"));
          const args = nodes(node.arguments);
          if (called === "isAnsweredHere") {
            const method = nameOf(child(args[1] ?? node, "property"));
            if (method !== "") uses.rpcsAsked.add(method);
            return;
          }
          const asks = nameOf(callee) || nameOf(child(callee ?? node, "callee"));
          const page = args.at(-1);
          if (ASKS_PAGE.test(asks) && page !== undefined) {
            const named: string[] = [];
            everyNode(page, (part) => {
              if (part.type === "StringLiteral") named.push(text(part.value));
            });
            for (const each of named) uses.pagesAsked.add(each);
            if (named.length === 0) uses.asksForListed = true;
            return;
          }
          if (OPENS_PAGE.test(called) && args[0]?.type === "StringLiteral") {
            if (screens.has(text(args[0].value))) uses.pages.add(text(args[0].value));
            visitAll([callee, ...args.slice(1)]);
            return;
          }
          visitAll(children(node));
          return;
        }
        case "Identifier":
        case "JSXIdentifier":
          if (isGlobal(nameOf(node), bound)) {
            refer(uses.next, { name: nameOf(node), member: null });
          }
          return;
        case "ObjectProperty":
          visitAll([node.computed === true ? child(node, "key") : undefined, child(node, "value")]);
          return;
        case "JSXAttribute":
          visitAll([child(node, "value")]);
          return;
        // A name compared with a page's opens nothing.
        case "BinaryExpression":
          visitAll(
            [child(node, "left"), child(node, "right")].filter(
              (side) => side?.type !== "StringLiteral" || !/^[!=]==?$/.test(text(node.operator)),
            ),
          );
          return;
        case "SwitchCase":
          visitAll(nodes(node.consequent));
          return;
        case "StringLiteral":
          if (file.startsWith(MOBILE) && screens.has(text(node.value))) {
            uses.pages.add(text(node.value));
            uses.listedPages.add(text(node.value));
          }
          return;
      }
      const inner = new Set(bound);
      if (/Function|ObjectMethod|ClassMethod/.test(node.type)) {
        if (node.type !== "FunctionDeclaration") inner.add(nameOf(child(node, "id")));
        for (const name of nodes(node.params).flatMap(boundNames)) inner.add(name);
      }
      if (node.type === "BlockStatement") {
        for (const statement of nodes(node.body)) {
          if (statement.type === "FunctionDeclaration") inner.add(nameOf(child(statement, "id")));
          if (statement.type !== "VariableDeclaration") continue;
          for (const variable of nodes(statement.declarations)) {
            for (const name of boundNames(child(variable, "id"))) inner.add(name);
          }
        }
      }
      visitAll(children(node), inner);
    };
    visit(root, new Set());
    return uses;
  }

  const objects = new Map<string, ReadonlyMap<string, Leads>>();

  /**
   * The members of the object a declaration holds or a function returns, each with its own leads:
   * `createBotEnvironmentAtoms` names fifty RPCs, and `botEnvironment.list` asks for one of them.
   */
  function membersOf(file: string, name: string): ReadonlyMap<string, Leads> {
    const key = `${file}#${name}`;
    const cached = objects.get(key);
    if (cached !== undefined) return cached;
    const members = new Map<string, Leads>();
    objects.set(key, members);
    const root = modules.get(file)?.declarations.get(name);
    if (root === undefined) return members;
    const body = child(root, "body");

    const locals = new Map<string, SyntaxNode>();
    if (body !== undefined) {
      everyNode(root, (node) => {
        const init = child(node, "init");
        if (node.type === "VariableDeclarator" && init !== undefined) {
          for (const local of boundNames(child(node, "id"))) {
            if (!locals.has(local)) locals.set(local, init);
          }
        }
        if (node.type === "FunctionDeclaration") locals.set(nameOf(child(node, "id")), node);
      });
    }
    const unwrap = (node: SyntaxNode | undefined): SyntaxNode | undefined =>
      node?.type.startsWith("TS") ? unwrap(child(node, "expression")) : node;
    const returned = (block: SyntaxNode) =>
      nodes(block.body)
        .filter((statement) => statement.type === "ReturnStatement")
        .map((statement) => child(statement, "argument"))
        .at(-1);
    const held = unwrap(body?.type === "BlockStatement" ? returned(body) : (body ?? root));

    const isCommandCall = (node: SyntaxNode | undefined): boolean =>
      node?.type === "CallExpression"
        ? /Command$/.test(nameOf(child(node, "callee")))
        : node?.type === "Identifier" && locals.has(nameOf(node))
          ? isCommandCall(locals.get(nameOf(node)))
          : false;
    const valueOf = (property: SyntaxNode) =>
      property.type === "ObjectMethod" ? property : child(property, "value")!;

    /** The property an object literal holds, itself or through a local it spreads. */
    const propertyOf = (object: SyntaxNode | undefined, member: string): SyntaxNode | undefined => {
      if (object?.type !== "ObjectExpression") return undefined;
      for (const property of [...nodes(object.properties)].reverse()) {
        const held =
          property.type === "SpreadElement"
            ? propertyOf(unwrap(locals.get(nameOf(child(property, "argument")))), member)
            : nameOf(child(property, "key")) === member
              ? property
              : undefined;
        if (held !== undefined) return held;
      }
      return undefined;
    };

    /** The leads of a member, with those of the locals it is made of. */
    const withLocals = (value: SyntaxNode): Leads => {
      const leads = noLeads();
      const seen = new Set<SyntaxNode>();
      const add = (part: SyntaxNode) => {
        if (seen.has(part)) return;
        seen.add(part);
        addLeads(leads, usesOf(file, part));
        follow(part);
      };
      const follow = (node: SyntaxNode): void => {
        const object = child(node, "object");
        if (node.type === "MemberExpression" && node.computed !== true && object !== undefined) {
          const local = unwrap(locals.get(nameOf(object)));
          const member = nameOf(child(node, "property"));
          const property = propertyOf(local, member);
          if (property !== undefined) return add(valueOf(property));
          const made = local?.type === "CallExpression" ? madeBy(local).get(member) : undefined;
          if (made !== undefined) return addLeads(leads, made);
        }
        const local = node.type === "Identifier" ? locals.get(nameOf(node)) : undefined;
        if (local !== undefined) add(local);
        for (const inner of children(node)) follow(inner);
      };
      add(value);
      leads.isCommand = isCommandCall(value);
      return leads;
    };
    const madeBy = (call: SyntaxNode): ReadonlyMap<string, Leads> => {
      const made = find(file, nameOf(child(call, "callee")));
      return made === null ? new Map() : membersOf(made.file, made.name);
    };
    const collect = (object: SyntaxNode) => {
      for (const property of nodes(object.properties)) {
        if (property.type !== "SpreadElement") {
          members.set(nameOf(child(property, "key")), withLocals(valueOf(property)));
          continue;
        }
        const argument = child(property, "argument")!;
        const spread = unwrap(locals.get(nameOf(argument)) ?? argument);
        if (spread?.type === "ObjectExpression") collect(spread);
        if (spread?.type !== "CallExpression") continue;
        for (const [member, leads] of madeBy(spread)) members.set(member, leads);
      }
    };
    if (held?.type === "ObjectExpression") collect(held);
    if (held?.type === "CallExpression" && body === undefined) {
      for (const [member, leads] of madeBy(held)) members.set(member, leads);
    }
    return members;
  }

  const read = new Map<string, Leads>();

  function leadsOf({ file, name, member }: Declaration): Leads {
    const key = `${file}#${name}.${member}`;
    const cached = read.get(key);
    if (cached !== undefined) return cached;
    const node = modules.get(file)!.declarations.get(name)!;
    const members = membersOf(file, name);
    // Atoms handed around whole say nothing about which of them is read.
    const isWhole = member === null && node.type === "CallExpression" && members.size > 0;
    const leads =
      (member === null ? undefined : members.get(member)) ??
      (isWhole ? noLeads() : usesOf(file, node));
    read.set(key, leads);
    return leads;
  }

  return {
    pages: [...screens.keys()],
    screenOf: (page: string) => find(STACK, screens.get(page) ?? ""),
    root: find(STACK, "RootStackLayout"),
    leadsOf,
  };
}

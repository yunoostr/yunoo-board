import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";

const SOURCE = NodePath.resolve(__dirname, "..");
const NEW_DESIGN = __dirname + NodePath.sep;

/** A component, by the file that declares it. */
type Component = { readonly file: string; readonly name: string };

const sources = new Map<string, string>();
function read(file: string): string {
  const source = sources.get(file) ?? NodeFS.readFileSync(file, "utf8");
  sources.set(file, source);
  return source;
}

/** What a file imports from other files of the app, by the name it uses. */
function importsOf(file: string): Map<string, Component> {
  const found = new Map<string, Component>();
  for (const [, names, specifier] of read(file).matchAll(
    /import \{([^}]*)\} from "(\.{1,2}\/[^"]+)"/g,
  )) {
    const target = NodePath.resolve(NodePath.dirname(file), `${specifier}.tsx`);
    if (!NodeFS.existsSync(target)) continue;
    for (const entry of names!.split(",")) {
      const [name, alias] = entry.trim().split(" as ");
      if (name) found.set(alias ?? name, { file: target, name });
    }
  }
  return found;
}

/** The text of a top-level function, up to the brace that closes it at the start of a line. */
function functionOf({ file, name }: Component): string {
  const source = read(file);
  const start = source.search(new RegExp(`^(export )?function ${name}\\(`, "m"));
  if (start < 0) return "";
  const end = source.indexOf("\n}\n", start);
  return source.slice(start, end < 0 ? undefined : end);
}

/** The components of the app that this one draws. */
function drawnBy(component: Component): Component[] {
  const imports = importsOf(component.file);
  return [...functionOf(component).matchAll(/<([A-Z]\w*)/g)].map(
    ([, name]) => imports.get(name!) ?? { file: component.file, name: name! },
  );
}

function hidesSystemBar(component: Component, seen = new Set<string>()): boolean {
  const key = `${component.file}#${component.name}`;
  if (seen.has(key)) return false;
  seen.add(key);
  return (
    component.name === "HideSystemBar" ||
    drawnBy(component).some((child) => hidesSystemBar(child, seen))
  );
}

/** The routes that open as a sheet under the system's bar, with the screen each one shows. */
function sheetRoutes(): { readonly route: string; readonly screen: Component }[] {
  const stack = NodePath.join(SOURCE, "Stack.tsx");
  const source = read(stack);
  const imports = importsOf(stack);
  const presets = [...source.matchAll(/^const (\w+) = sheetRoute\(([\s\S]*?)\);$/gm)]
    .filter(([, , options]) => !options!.includes('header: "none"'))
    .map(([, name]) => name!);
  return [
    ...source.matchAll(/^( +)(\w+): createNativeStackScreen\(\{\n([\s\S]*?)\n\1\}\)/gm),
  ].flatMap(([, , route, body]) => {
    const options = /options: ([\s\S]*)/.exec(body!)?.[1] ?? "";
    const isSheet =
      (options.includes("sheetRoute(") && !options.includes('header: "none"')) ||
      presets.some((preset) => options.includes(preset));
    const screen = imports.get(/screen: (\w+)/.exec(body!)?.[1] ?? "");
    return isSheet && screen ? [{ route: route!, screen }] : [];
  });
}

/** The sheets of the new design a route can show: its screen, or what its screen hands over to. */
function newDesignSheets(screen: Component): Component[] {
  if (screen.file.startsWith(NEW_DESIGN)) return [screen];
  return drawnBy(screen).filter(({ file }) => file.startsWith(NEW_DESIGN));
}

it("leaves no system bar over a sheet the new design draws", () => {
  const sheets = sheetRoutes().flatMap(({ route, screen }) =>
    newDesignSheets(screen).map((sheet) => ({ route, sheet })),
  );
  // The search above still finds them, whichever way a route reaches its sheet.
  expect(sheets.map(({ route }) => route)).toEqual(
    expect.arrayContaining([
      "PullRequestFiles",
      "PullRequestReview",
      "ThreadAgents",
      "ThreadBackgroundWork",
      "ThreadPullRequests",
      "ThreadReviewComment",
      "GitOverview",
      "GitCommit",
      "GitBranches",
      "GitConfirm",
    ]),
  );
  expect(
    sheets
      .filter(({ sheet }) => !hidesSystemBar(sheet))
      .map(({ route, sheet }) => `${route}: ${sheet.name}`),
  ).toEqual([]);
});

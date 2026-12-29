import { expect, it } from "vite-plus/test";

import { type FingerprintSource, runtimeVersionHash } from "./runtime-version-hash.ts";

const pnpm = "../../node_modules/.pnpm";
interface Checkout {
  /** The pnpm folder of expo, which names its peers. */
  readonly expo?: string;
  readonly swift?: string;
  readonly folderHash?: string;
}
const sources = ({
  expo = "expo@57.0.4_typescript@6.0.3",
  folderHash = "folder-1",
  swift = "swift-1",
}: Checkout = {}): ReadonlyArray<FingerprintSource> => {
  const ios = `${pnpm}/${expo}/node_modules/expo/ios`;
  return [
    {
      type: "dir",
      filePath: ios,
      reasons: ["expoAutolinkingIos"],
      hash: folderHash,
      debugInfo: {
        path: ios,
        hash: folderHash,
        children: [
          { path: `${ios}/Expo.podspec`, hash: "podspec-1" },
          null,
          {
            path: `${ios}/App`,
            hash: folderHash,
            children: [{ path: `${ios}/App/App.swift`, hash: swift }],
          },
        ],
      },
    },
    { type: "contents", id: "expoConfig", reasons: ["expoConfig"], hash: "config-1" },
    { type: "contents", id: "xcodeImage", reasons: ["iosOnly"], hash: "image-1" },
    {
      type: "package",
      name: "expo-audio",
      version: "57.0.1",
      reasons: ["expoConfigPlugins"],
      hash: "package-1",
    },
  ];
};
const patches = new Map([["expo-audio@57.0.1", "patch-1"]]);
const before = runtimeVersionHash("ios", sources(), patches);

it("stays the same when only the names of pnpm's folders change", () => {
  // Expo's own hash of a folder covers the paths in it, so it changes with the name.
  for (const expo of [
    "expo@57.0.4_typescript@6.0.4",
    "expo@57.0.4_@types+emscripten@1.41.5_typescript@6.0.3",
  ]) {
    expect(runtimeVersionHash("ios", sources({ expo, folderHash: "folder-2" }), patches)).toBe(
      before,
    );
  }
});

it("changes with a native file, its place in the package or a patch", () => {
  const moved = JSON.stringify(sources()).replaceAll("App.swift", "Main.swift");
  const hashes = [
    before,
    runtimeVersionHash("ios", sources({ swift: "swift-2" }), patches),
    runtimeVersionHash("ios", JSON.parse(moved), patches),
    runtimeVersionHash("ios", sources(), new Map([["expo-audio@57.0.1", "patch-2"]])),
    runtimeVersionHash("ios", sources(), new Map()),
  ];
  expect(new Set(hashes).size).toBe(hashes.length);
});

it("ignores a patch of another package and what only the other platform reads", () => {
  const other = new Map([...patches, ["vite@8.0.0", "patch-1"]]);
  expect(runtimeVersionHash("ios", sources(), other)).toBe(before);
  const withoutImage = sources().filter((source) => !source.reasons.includes("iosOnly"));
  expect(runtimeVersionHash("android", sources(), patches)).toBe(
    runtimeVersionHash("android", withoutImage, patches),
  );
  expect(runtimeVersionHash("ios", withoutImage, patches)).not.toBe(before);
});

it("refuses a folder whose files Expo did not list", () => {
  const [folder] = sources();
  if (folder?.type !== "dir") throw new Error("not a folder");
  const { debugInfo: _, ...unlisted } = folder;
  expect(() => runtimeVersionHash("ios", [unlisted], patches)).toThrow("did not list the files");
  expect(() => runtimeVersionHash("ios", [], patches)).toThrow("hashed nothing");
});

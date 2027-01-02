import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { formatStars } from "./stats";

describe("formatStars", () => {
  it.each([
    [null, null],
    [0, null],
    [49, null],
    [50, "50"],
    [999, "999"],
    [1000, "1k"],
    [1299, "1.2k"],
    [99_999, "99.9k"],
    [123_456, "123k"],
  ])("shows %s as %s", (count, shown) => {
    expect(formatStars(count, "en")).toBe(shown);
  });

  it("writes thousands the French way", () => {
    expect(formatStars(1299, "fr")).toBe("1,2\u00a0k");
  });
});

describe("githubStars", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("YUNOO_GITHUB_STARS", "");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  const read = async () => (await import("./stats")).githubStars();

  it("asks GitHub once for the whole build", async () => {
    const fetch = vi.fn(async () => Response.json({ stargazers_count: 72 }));
    vi.stubGlobal("fetch", fetch);
    const { githubStars } = await import("./stats");
    expect([await githubStars(), await githubStars()]).toEqual([72, 72]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a refusal", async () => Response.json({ message: "rate limited" }, { status: 403 })],
    ["an answer without a count", async () => Response.json({})],
    ["a page that is not JSON", async () => new Response("<html>")],
    ["no network", async () => Promise.reject(new TypeError("fetch failed"))],
  ])("gives no count after %s, and lets the build go on", async (_, answer) => {
    vi.stubGlobal("fetch", answer);
    expect(await read()).toBeNull();
  });
});

import { searchableMessageSegments } from "@yunoo/shared/threadFindText";
import { describe, expect, it } from "vite-plus/test";

import { isLinkTargetLabel, linkBadgeTarget, linkFindText } from "./linkBadges.ts";

const kindOf = (href: string) => linkBadgeTarget(href)?.kind ?? null;

describe("linkBadgeTarget", () => {
  it("reads Linear issues and projects, with the name the address spells", () => {
    expect(linkBadgeTarget("https://linear.app/acme/issue/ENG-12/fix-the-login-page")).toEqual({
      kind: "linear",
      reference: { workspace: "acme", type: "issue", key: "ENG-12" },
      number: "ENG-12",
      guess: "Fix the login page",
    });
    expect(linkBadgeTarget("https://linear.app/acme/issue/ENG-12")).toMatchObject({ guess: "" });
    expect(
      linkBadgeTarget("https://linear.app/acme/project/rentr%C3%A9e-4f2a9c1b7d3e/overview"),
    ).toEqual({
      kind: "linear",
      reference: { workspace: "acme", type: "project", key: "4f2a9c1b7d3e" },
      number: null,
      guess: "Rentrée",
    });
  });

  it("keeps an address the server would refuse out of the names it is asked for", () => {
    const long = "a".repeat(200);
    expect(kindOf(`https://linear.app/${long}/issue/ENG-12`)).toBe("site");
    expect(kindOf(`https://linear.app/acme/issue/ENG-1${"0".repeat(80)}`)).toBe("site");
    expect(kindOf(`https://linear.app/${long}/project/spring-4f2a9c1b7d3e`)).toBe("site");
  });

  it("reads pull requests and issues on their public host", () => {
    expect(linkBadgeTarget("https://github.com/acme/site/pull/48/files#diff-1")).toEqual({
      kind: "pull-request",
      host: "github.com",
      repository: "acme/site",
      number: "#48",
    });
    expect(linkBadgeTarget("https://github.com/acme/site/issues/31")).toEqual({
      kind: "issue",
      host: "github.com",
      repository: "acme/site",
      number: "#31",
    });
  });

  it.each([
    "https://linear.app.evil.example/acme/issue/ENG-12/fix",
    "https://linear.app@evil.example/acme/issue/ENG-12/fix",
    "https://evil.example/linear.app/acme/issue/ENG-12",
    "https://xn--lnear-q4a.app/acme/issue/ENG-12",
    "https://lınear.app/acme/issue/ENG-12",
    "https://linear.app:8443/acme/issue/ENG-12",
    "http://linear.app/acme/issue/ENG-12",
    "https://github.com.evil.example/acme/site/pull/48",
    "https://github.evil.example/acme/site/pull/48",
    "https://github-com.example/acme/site/issues/48",
    "https://github.com@evil.example/acme/site/pull/48",
    "https://gist.github.com/acme/site/pull/48",
    "https://github.com:8443/acme/site/pull/48",
  ])("takes %s for a site named by its real host", (href) => {
    const target = linkBadgeTarget(href);
    expect(target?.kind).toBe("site");
    const host = new URL(href).host;
    expect(target?.kind === "site" && target.name.startsWith(host)).toBe(true);
  });

  it("keeps the registered domain of a long host and shortens a long path", () => {
    const long = linkBadgeTarget(`https://accounts.google.com.${"a".repeat(50)}.evil.example/x`);
    expect(long).toMatchObject({ kind: "site" });
    expect(long?.kind === "site" && long.name).toMatch(/^….*\.evil\.example$/);
    expect(
      linkBadgeTarget("https://www.example.com/docs/guides/getting-started/install.html?x=1"),
    ).toMatchObject({ name: "example.com/…/install.html" });
    expect(linkBadgeTarget("https://example.com/")).toMatchObject({ name: "example.com" });
  });

  it("leaves characters that would reorder the text encoded", () => {
    const target = linkBadgeTarget("https://example.com/%E2%80%AEgnp.exe");
    expect(target?.kind === "site" && target.name).toBe("example.com/%E2%80%AEgnp.exe");
    expect(linkBadgeTarget("https://linear.app/a/issue/ENG-1/%E2%80%AEevil")).toMatchObject({
      guess: "",
    });
  });

  it("has nothing for an address that is not a web page", () => {
    expect(["mailto:a@example.com", "javascript:alert(1)", "/src/app.ts"].map(kindOf)).toEqual([
      null,
      null,
      null,
    ]);
  });
});

describe("isLinkTargetLabel", () => {
  const named = (label: string, href: string, names: ReadonlyArray<string> = []) =>
    isLinkTargetLabel(label, href, linkBadgeTarget(href)!, names);
  const ticket = "https://linear.app/acme/issue/ENG-12/fix-the-login-page";
  const pull = "https://github.com/acme/site/pull/48";

  it("takes the address, the number and Yunoo's own name as no choice", () => {
    expect(named(ticket, ticket)).toBe(true);
    expect(named("ENG-12", ticket)).toBe(true);
    expect(named("ENG-12: Fix the login page", ticket, ["Fix the login page"])).toBe(true);
    for (const label of ["#48", "PR #48", "acme/site#48", "github.com/acme/site/pull/48"]) {
      expect(named(label, pull)).toBe(true);
    }
    expect(named("Hours of the oven (#48)", pull, ["Hours of the oven"])).toBe(true);
    expect(named("example.com/a", "https://www.example.com/a/")).toBe(true);
  });

  it("keeps any other text, another address above all", () => {
    expect(named("the login ticket", ticket, ["Fix the login page"])).toBe(false);
    expect(named("the report", "https://example.com/report")).toBe(false);
    expect(named("#48", "https://example.com/48")).toBe(false);
    expect(named("https://linear.app/acme/issue/ENG-12", "https://evil.example/")).toBe(false);
  });

  it("reads a very long label without stalling", () => {
    expect(named(`${"a/".repeat(100_000)}!`, pull)).toBe(false);
  });
});

describe("linkFindText", () => {
  it("reads a bare address by the name its badge can give it", () => {
    const bare = (href: string) => linkFindText(href, href);
    expect(bare("https://linear.app/acme/issue/ENG-12/fix-the-login-page")).toBe(
      "Fix the login page ENG-12",
    );
    expect(bare("https://linear.app/acme/issue/ENG-12")).toBe("ENG-12");
    expect(bare("https://github.com/acme/site/pull/48")).toBe("acme/site #48");
    expect(bare("https://docs.example.com/guide/start")).toBe("docs.example.com/guide/start");
    expect(linkFindText("www.example.com", "http://www.example.com")).toBe("example.com");
  });

  // The web client's test of the same name reads the same text off the screen.
  it("gives the server the text the screen is searched by", () => {
    const text =
      "The login page: https://linear.app/acme/issue/ENG-12/fix-the-login-page, https://github.com/acme/site/pull/48, [PR #48](https://github.com/acme/site/pull/48) and [Opening hours](https://github.com/acme/site/pull/48).\n\nThe guide is https://docs.example.com/guide/start, [the login guide](https://docs.example.com/guide/start) or [this file](/tmp/project/App.tsx) and [App.tsx](/tmp/project/App.tsx).";
    expect(
      searchableMessageSegments(
        { role: "assistant", text, streaming: false },
        linkFindText,
        "/tmp/project",
      ),
    ).toEqual([
      "The login page: Fix the login page ENG-12, acme/site #48, PR #48 and Opening hours.",
      "The guide is docs.example.com/guide/start, the login guide or this file and App.tsx.",
    ]);
  });

  it("reads any other text as written, whatever the badge shows", () => {
    const pull = "https://github.com/acme/site/pull/48";
    for (const label of ["PR #48", "Opening hours (#48)", "Delete everything"]) {
      expect(linkFindText(label, pull)).toBe(label);
    }
    expect(linkFindText("a@example.com", "mailto:a@example.com")).toBe("a@example.com");
  });

  it("compares a very long text with its link only as it is", () => {
    const long = `https://docs.example.com/guide?q=${"/".repeat(100_000)}`;
    expect(linkFindText(`${long}!`, long)).toBe(`${long}!`);
    expect(linkFindText(long, long)).toBe("docs.example.com/guide");
    expect(linkFindText(long.replace("https://", ""), long)).toBe(long.replace("https://", ""));
  });
});

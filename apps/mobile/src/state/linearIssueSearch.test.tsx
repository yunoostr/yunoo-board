import { EnvironmentId, type LinearIssueSearchResult } from "@yunoo/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const server = vi.hoisted(() => ({
  answers: new Map<string, { data: unknown; error: string | null; isPending: boolean }>(),
  asked: [] as string[],
}));
vi.mock("./linear", () => ({
  linearWorkspaceEnvironment: {
    issueSearch: ({ input }: { readonly input: { readonly query: string } }) => {
      server.asked.push(input.query);
      return input.query;
    },
  },
}));
vi.mock("./query", () => ({
  useEnvironmentQuery: (query: string | null) =>
    query === null
      ? { data: null, error: null, isPending: false }
      : (server.answers.get(query) ?? { data: null, error: null, isPending: true }),
}));
vi.mock("./queries", async () => {
  const { useEffect, useState } = await import("react");
  return {
    useDebouncedValue: <A,>(value: A, delay: number) => {
      const [settled, settle] = useState(value);
      useEffect(() => {
        const timer = setTimeout(() => settle(value), delay);
        return () => clearTimeout(timer);
      }, [value, delay]);
      return settled;
    },
  };
});

import { useLinearIssueSearch, type LinearIssueSearch } from "./linearIssueSearch";

const issue = (identifier: string, title: string) => ({
  identifier,
  title,
  url: `https://linear.app/acme/issue/${identifier}`,
  status: null,
});
const OVEN = issue("ENG-12", "Prepare the oven");
const CLAY = issue("ENG-18", "Order the clay");
const found = (
  issues: LinearIssueSearchResult["issues"],
  isReading = false,
): LinearIssueSearchResult => ({ hasCopy: true, isReading, issues });

let root: Root;
let search: LinearIssueSearch;
let environment = "one";

function Probe(props: { readonly query: string | null; readonly on: string }) {
  search = useLinearIssueSearch(EnvironmentId.make(props.on), props.query);
  return null;
}
const type = (query: string | null) =>
  act(async () => root.render(<Probe query={query} on={environment} />));
const wait = (ms: number) => act(async () => vi.advanceTimersByTime(ms));
const answer = async (query: string, data: LinearIssueSearchResult | null, isPending = false) => {
  server.answers.set(query, { data, error: data === null ? "refused" : null, isPending });
  await type(query);
};
const listed = () => search.issues.map(({ identifier }) => identifier);

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  server.answers.clear();
  server.asked = [];
  environment = "one";
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

it("asks nothing before a “#”, and holds the list for a first answer only so long", async () => {
  await type(null);
  expect(search).toMatchObject({ isPending: false, holdsList: false });
  expect(server.asked).toEqual([]);

  await type("");
  expect(search).toMatchObject({ isPending: true, holdsList: true, issues: [] });
  await wait(799);
  expect(search.holdsList).toBe(true);
  await wait(1);
  expect(search).toMatchObject({ isPending: true, holdsList: false });

  await answer("", found([OVEN]));
  expect(search).toMatchObject({ holdsList: false });
  expect(listed()).toEqual(["ENG-12"]);
});

it("keeps the issues that still fit until the next answer", async () => {
  await answer("", found([OVEN, CLAY]));
  expect(search).toMatchObject({ holdsList: false });

  await type("cl");
  expect(server.asked).not.toContain("cl");
  expect(listed()).toEqual(["ENG-18"]);
  expect(search).toMatchObject({ isPending: true, holdsList: false });

  await wait(180);
  expect(server.asked).toContain("cl");
  await answer("cl", found([CLAY]));
  expect(search).toMatchObject({ isPending: false });
});

it("says a first copy is being read, until its issues are there", async () => {
  await answer("", { hasCopy: false, isReading: true, issues: [] }, true);
  expect(search).toMatchObject({ isReading: true, holdsList: false });
  await wait(3000);
  await answer("", found([OVEN]));
  expect(search).toMatchObject({ isReading: false });
});

it("has no issue from a server that cannot search, or of another server", async () => {
  await answer("", found([OVEN]));
  environment = "two";
  server.answers.set("", { data: null, error: null, isPending: true });
  await type("");
  expect(listed()).toEqual([]);

  // An older server, or one Linear refused: the request fails.
  await answer("", null);
  expect(search).toMatchObject({
    hasCopy: false,
    isPending: false,
    holdsList: false,
    issues: [],
  });

  // The next letters no longer hold the list back for it, unless it answers again.
  await type("o");
  expect(search).toMatchObject({ isPending: true, holdsList: false });
  await wait(180);
  await answer("o", found([OVEN]));
  expect(listed()).toEqual(["ENG-12"]);
});

it("leaves a query longer than the server takes to the pull requests", async () => {
  await type("a".repeat(257));
  await wait(200);
  expect(server.asked).toEqual([]);
  expect(search.isPending).toBe(false);
});

import type { EnvironmentProject } from "@yunoo/client-runtime/state/models";
import { presentThreadShell } from "@yunoo/client-runtime/state/shell";
import { EnvironmentId, ThreadId } from "@yunoo/contracts";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

import { makeRawThreadShell } from "../../test-fixtures";

const state = vi.hoisted(() => ({ project: {} as Partial<EnvironmentProject> }));
const Row = (props: { readonly detail: ReactNode }) => <p>{props.detail}</p>;

vi.mock("react-native", () => ({ View: () => null, Pressable: () => null }));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: () => ({ machineByEnvironmentId: new Map() }),
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: (props: { readonly children?: ReactNode }) => props.children,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ThreadDot", () => ({
  ThreadDot: () => null,
  useThreadDot: () => ({ state: { dot: "replied" }, label: "Replied" }),
}));
vi.mock("../../components/BotFace", () => ({ BotFace: () => null }));
vi.mock("./BotRows", () => ({ EnvironmentBadge: () => null }));
vi.mock("../../state/entities", () => ({ useProjects: () => [state.project] }));
vi.mock("../../state/presentation", () => ({ threadListEnvironmentsAtom: null }));
vi.mock("../../state/use-thread-pr", () => ({ useThreadPr: () => null }));
vi.mock("../threads/thread-search-match", () => ({ ThreadSearchMatchExcerpt: () => null }));
vi.mock("./useWithoutBotRows", () => ({ useThreadRowActions: () => ({}) }));
vi.mock("../threads/thread-list-v2-items", () => ({
  ThreadListV2PendingRow: (props: { readonly renderBody: (input: object) => ReactNode }) =>
    props.renderBody({}),
}));
vi.mock("./ThreadGestureRow", async () => {
  const { standsForNoProject } = await import("./bots-list.logic");
  return {
    TitleLineSlot: () => null,
    SelectionCheckbox: () => null,
    useTitleLine: () => ({ dotSize: 18, largeText: false }),
    useTimeText: () => "",
    ThreadGestureRow: (props: {
      readonly renderBody: (input: object, info: object) => ReactNode;
    }) =>
      props.renderBody(
        {},
        {
          projectTitle: state.project.title,
          withoutProject: standsForNoProject(state.project),
          environmentLabel: null,
        },
      ),
  };
});

import { WithoutBotPendingRow, WithoutBotThreadRow } from "./WithoutBotRows";

const studio = EnvironmentId.make("studio");
const raw = makeRawThreadShell({ id: ThreadId.make("clay") });
const thread = presentThreadShell(studio, raw);

/** The second line of a thread, then of a draft, in the new design. */
function lines(project: Partial<EnvironmentProject>) {
  state.project = { environmentId: studio, id: thread.projectId, ...project };
  const task = {
    kind: "draft",
    environmentId: studio,
    projectId: thread.projectId,
    title: "Clay",
    createdAt: null,
  } as object as Parameters<typeof WithoutBotPendingRow>[0]["task"];
  return [
    <WithoutBotThreadRow
      key="thread"
      thread={thread}
      now={0}
      showEnvironment={false}
      selected={false}
      bot={null}
      match={null}
      searchQuery=""
      row={Row}
    />,
    <WithoutBotPendingRow key="draft" task={task} now={0} row={Row} />,
  ].map((row) => renderToStaticMarkup(row).replace(/<\/?p>/g, ""));
}

it("names the project of a thread, and nothing for a thread without one", () => {
  expect(lines({ title: "Shop" })).toEqual(["Shop", "Draft · Shop"]);
  expect(lines({ title: "No project", isScratch: true })).toEqual(["", "Draft"]);
  expect(lines({ title: "Ideas", isScratch: true, hasCustomTitle: true })).toEqual([
    "Ideas",
    "Draft · Ideas",
  ]);
});

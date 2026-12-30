import type { HeldIssuePage } from "@yunoo/client-runtime/issue-list";
import { DEFAULT_PR_LIST_CONTROLS } from "@yunoo/client-runtime/pull-request-list";
import { spaceView } from "@yunoo/client-runtime/state/open-space";
import { shownSpaces } from "@yunoo/client-runtime/state/spaces";
import { BotId, EnvironmentId, ProjectId, SPACE_COLORS, SpaceId } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { InboxPageEntry } from "../../features/inbox/inbox-page";
import type { EnvironmentAutomations } from "../../state/automations";
import {
  entriesInSpace,
  issueInputInSpace,
  issuePagesInSpace,
  machinesInSpace,
  projectsInSpace,
  pullRequestControlsInSpace,
  pullRequestInputInSpace,
  type SpaceProjects,
  spacesOfInboxEntry,
  waitingElsewhere,
} from "./space-content.logic";

const laptop = EnvironmentId.make("laptop");
const studio = EnvironmentId.make("studio");
const pottery = SpaceId.make("pottery");
const books = SpaceId.make("books");
const nour = BotId.make("nour");
const at = "2026-01-01T00:00:00.000Z";
const space = (id: SpaceId, isDefault: boolean) => ({
  id,
  name: id,
  color: SPACE_COLORS[0],
  icon: null,
  isDefault,
  createdAt: at,
  updatedAt: at,
});
const view = spaceView(
  new Map([
    [
      laptop,
      shownSpaces(
        {
          spaces: [space(pottery, true), space(books, false)],
          bots: [{ botId: nour, spaceId: books }],
        },
        "Laptop",
      ),
    ],
  ]),
  { environmentId: laptop, spaceId: books },
);

describe("spacesOfInboxEntry", () => {
  const request = {
    source: "automation",
    environmentId: laptop,
    item: { id: "request", automationId: "newsletter" },
  } as InboxPageEntry;
  const spaces = (entry: InboxPageEntry, machines: ReadonlyArray<EnvironmentAutomations>) =>
    spacesOfInboxEntry(view, entry, machines).map(({ spaceId }) => spaceId);

  it("puts a request where its automation is, in both spaces of its bots", () => {
    const machine = {
      environmentId: laptop,
      kind: "listed",
      list: {
        automations: [{ id: "newsletter", name: "Newsletter", bots: [nour, BotId.make("felix")] }],
      },
    } as unknown as EnvironmentAutomations;
    expect(spaces(request, [machine]).toSorted()).toEqual([books, pottery]);
  });

  it("waits for the automations before it says where a request is", () => {
    const loading = { environmentId: laptop, kind: "loading" } as EnvironmentAutomations;
    expect(spaces(request, [loading])).toEqual([]);
  });

  it("leaves a workflow written in code in the default space", () => {
    const question = { source: "workflow", environmentId: laptop } as InboxPageEntry;
    expect(spaces(question, [])).toEqual([pottery]);
  });
});

describe("waitingElsewhere", () => {
  const inPottery = { environmentId: laptop, spaceId: pottery };
  const inBooks = { environmentId: laptop, spaceId: books };
  const onStudio = { environmentId: studio, spaceId: pottery };
  // Each request, by the spaces it is in; the last one is not known yet.
  const requests = [[inPottery, onStudio], [inPottery, inBooks], [inBooks], [inPottery], []];

  it("counts each request that only waits in other spaces once", () => {
    expect(waitingElsewhere(view, requests)).toBe(2);
  });

  it("counts none while every space shows", () => {
    expect(waitingElsewhere({ ...view, open: null }, requests)).toBe(0);
  });
});

describe("what a page of the open space asks and keeps", () => {
  const [site, shop] = [ProjectId.make("site"), ProjectId.make("shop")];
  const inBooks: SpaceProjects = new Map([[laptop, { used: [shop], others: [site] }]]);

  const asked = { state: "open" } as const;
  const ofShop = { ...asked, projectId: shop };

  it("keeps its machine, and the projects it uses or does not know yet", () => {
    expect(
      machinesInSpace([{ environmentId: laptop }, { environmentId: studio }], inBooks),
    ).toEqual([{ environmentId: laptop }]);
    const project = (environmentId: EnvironmentId, id: string) => ({
      environmentId,
      id: ProjectId.make(id),
    });
    const all = [project(laptop, "site"), project(laptop, "shop"), project(studio, "shop")];
    expect(projectsInSpace(all, inBooks)).toEqual([all[1]]);
    expect(projectsInSpace(all, null)).toEqual(all);
  });

  it("asks for its projects alone, and for everything under All", () => {
    expect(issueInputInSpace(asked, inBooks)).toEqual({ ...asked, excludeProjectIds: [site] });
    expect(pullRequestInputInSpace(asked, laptop, inBooks)).toEqual({
      ...asked,
      projectIds: [shop],
    });
    expect(pullRequestInputInSpace(ofShop, laptop, inBooks)).toEqual(ofShop);
    expect(issueInputInSpace(asked, null)).toEqual(asked);
    expect(pullRequestInputInSpace(asked, laptop, null)).toEqual(asked);
  });

  it("tells the projects of each machine apart when several hold the space", () => {
    const onBoth: SpaceProjects = new Map([
      [laptop, { used: [shop], others: [site] }],
      [studio, { used: [site], others: [] }],
    ]);
    // The same request goes to both, so the project one of them uses stays.
    expect(issueInputInSpace(asked, onBoth)).toEqual(asked);
    expect(pullRequestInputInSpace(asked, laptop, onBoth)).toEqual({
      ...asked,
      projectIds: [shop],
    });
    expect(pullRequestInputInSpace(asked, studio, onBoth)).toEqual(asked);
    const entries = [laptop, studio].map((environmentId) => ({ environmentId, projectId: site }));
    expect(entriesInSpace(entries, onBoth)).toEqual([entries[1]]);
  });

  it("leaves aside a project filter chosen in another space", () => {
    const filtered = (projectId: ProjectId, projectEnvironmentId: EnvironmentId) =>
      pullRequestControlsInSpace(
        { ...DEFAULT_PR_LIST_CONTROLS, projectId, projectEnvironmentId },
        inBooks,
      ).projectId;
    expect(filtered(shop, laptop)).toBe(shop);
    expect(filtered(site, laptop)).toBeUndefined();
    expect(filtered(shop, studio)).toBeUndefined();
  });

  it("drops what an older server answers of other projects", () => {
    const page = {
      entries: [{ projectId: site }, { projectId: shop }],
      errors: [{ projectId: site }],
      answer: { scopes: [{ projectId: site }, { projectId: shop }] },
    } as unknown as HeldIssuePage;
    const kept = issuePagesInSpace(new Map([[laptop, page]]), inBooks).get(laptop);
    expect(kept?.entries).toEqual([{ projectId: shop }]);
    expect(kept?.errors).toEqual([]);
    expect(kept?.answer.scopes).toEqual([{ projectId: shop }]);
  });
});

import {
  type AppAccount,
  AutomationId,
  type Bot,
  BOTS_SIGN_IN_INSTANCE_IDS,
  type BotProtectionState,
  EnvironmentId,
  type ProviderAuthState,
} from "@yunoo/contracts";
import { AsyncResult } from "effect/reactivity";
import { useSyncExternalStore } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../../test/render";
import { AppProtectionNotice } from "./AppProtectionNotice";
import { hugo, juno, milo, protection, signedIn } from "./protection.testkit";

const here = EnvironmentId.make("here");

/** The server, as this page sees it. */
const server = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    state: null as unknown,
    auth: {} as Record<string, unknown>,
    sent: [] as Array<{ readonly what: string; readonly input: unknown }>,
    /** Whether the server takes what is asked. */
    refuses: false,
    opened: [] as Array<string>,
    listeners,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    tell: () => {
      for (const listener of listeners) listener();
    },
  };
});
const says = (state: BotProtectionState) =>
  act(() => {
    server.state = state;
    server.tell();
  });
const auth = (agent: "claude" | "codex" | "gitHub", given: Partial<ProviderAuthState>) =>
  act(() => {
    const id = agent === "gitHub" ? "yunoo-bots-github" : BOTS_SIGN_IN_INSTANCE_IDS[agent];
    server.auth = {
      ...server.auth,
      [id]: { phase: "idle", flowId: null, message: null, ...given },
    };
    server.tell();
  });

vi.mock(import("~/state/botProtection"), () => ({
  botProtectionEnvironment: {
    turnOn: { label: "turn-on" },
    cancel: { label: "cancel" },
  } as never,
  useBotProtection: (() => ({
    state: useSyncExternalStore(server.subscribe, () => server.state),
    settled: true,
  })) as never,
}));
vi.mock(import("~/state/server"), async (original) => ({
  ...(await original()),
  serverEnvironment: {
    providerAuthState: ({ input }: { readonly input: { readonly instanceId: string } }) =>
      input.instanceId,
    startProviderAuth: { label: "sign-in" },
    completeProviderAuth: { label: "code" },
    cancelProviderAuth: { label: "cancel-sign-in" },
  } as never,
}));
vi.mock(import("~/state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: ((id: string) => ({
    data: useSyncExternalStore(server.subscribe, () => server.auth[id] ?? null),
    error: null,
  })) as never,
}));
vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (({ label }: { readonly label: string }) =>
    async ({ input }: { readonly input: unknown }) => {
      server.sent.push({ what: label, input });
      return server.refuses ? { _tag: "Failure" } : AsyncResult.success(undefined);
    }) as never,
}));
vi.mock(import("~/state/session"), async (original) => {
  const Option = await import("effect/Option");
  return {
    ...(await original()),
    usePreparedConnection: (() =>
      Option.some({
        target: { _tag: "PrimaryConnectionTarget" },
        httpBaseUrl: "http://127.0.0.1:3773",
      })) as never,
  };
});
vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useEnvironment: (() => ({ label: "Atelier" })) as never,
}));
vi.mock(import("../atelier/apps/useAtelierApps"), async (original) => ({
  ...(await original()),
  useAppsShown: () => true,
}));
vi.mock(import("~/localApi"), async (original) => ({
  ...(await original()),
  ensureLocalApi: (() => ({
    shell: { openExternal: async (url: string) => void server.opened.push(url) },
  })) as never,
}));

const bot = (given: typeof hugo, permissions = "full-access") =>
  ({ ...given, permissions }) as unknown as Bot;
const gmail = (...bots: ReadonlyArray<typeof hugo>): AppAccount => ({
  id: "ca_1",
  app: "gmail",
  status: "connected",
  label: null,
  connectedAt: "2026-12-04T12:00:00.000Z",
  bots: bots.map(({ id }) => ({ id, access: "read" })),
});
const show = (
  state: BotProtectionState,
  given: { readonly accounts?: ReadonlyArray<AppAccount>; readonly bots?: ReadonlyArray<Bot> } = {},
) => {
  server.state = state;
  server.auth = {};
  server.sent = [];
  server.opened = [];
  server.refuses = false;
  return render(
    <AppProtectionNotice
      environmentId={here}
      accounts={given.accounts ?? [gmail(hugo)]}
      bots={given.bots ?? [bot(hugo), bot(juno), bot(milo)]}
    />,
  );
};
const button = (name: string) => page.getByRole("button", { name, exact: true });
const title = (name: string) => page.getByRole("heading", { name, exact: true });
const alert = (hasText: RegExp) => page.getByRole("alert").filter({ hasText });
const press = (name: string) => userEvent.click(button(name));
const asked = () => server.sent.map(({ what }) => what);

const openDialog = async () => {
  await userEvent.click(page.getByRole("button", { name: "Protect my apps" }));
  await expect.element(page.getByRole("dialog")).toBeVisible();
};

it("warns only of a bot in full access that has the app", async () => {
  await using screen = await show(protection());
  await expect.element(screen.getByText(/^Hugo works in Full access/)).toBeVisible();
  await screen.rerender(
    <AppProtectionNotice
      environmentId={here}
      accounts={[gmail(hugo)]}
      bots={[bot(hugo, "auto-accept-edits"), bot(juno)]}
    />,
  );
  await expect.element(screen.getByText(/Full access/)).not.toBeInTheDocument();
  await screen.rerender(
    <AppProtectionNotice environmentId={here} accounts={[]} bots={[bot(hugo)]} />,
  );
  await expect.element(screen.getByText(/Full access/)).not.toBeInTheDocument();
});

it("says so where protection doesn't exist, without a button that fails", async () => {
  await using screen = await show(protection({ setup: { turnOn: "none" } }));
  await expect
    .element(screen.getByText("Yunoo can’t protect your apps on this computer yet."))
    .toBeVisible();
  await expect.element(screen.getByRole("button")).not.toBeInTheDocument();
});

it("goes from the first word to protected apps", async () => {
  await using screen = await show(protection());
  await openDialog();
  await expect
    .element(page.getByText(/You reconnect Claude and Codex for your bots/))
    .toBeVisible();
  await expect
    .element(
      page.getByText(/A bot already at work moves.*What it started before keeps your account/),
    )
    .toBeVisible();
  await userEvent.click(page.getByRole("dialog").getByRole("button", { name: "Protect my apps" }));
  expect(asked()).toEqual(["turn-on"]);
  await expect.element(title("Getting ready")).toBeVisible();
  await says(protection({ setup: { step: "password" } }));
  await expect.element(title("Type this computer’s password")).toHaveFocus();
  await says(protection({ setup: { step: "applying" } }));
  await expect.element(button("Cancel")).not.toBeInTheDocument();

  const none = { claude: "notConnected", codex: "notConnected", gitHub: "notConnected" } as const;
  await says(signedIn(none));
  await expect.element(title("Connect Claude for your bots")).toHaveFocus();
  await press("Connect Claude");
  await auth("claude", {
    phase: "waiting",
    flowId: "f1",
    interaction: {
      type: "browser",
      id: "i",
      url: "https://claude.ai/oauth",
      requiresConsent: false,
      acceptsCallback: true,
    },
  });
  await press("Open Claude");
  expect(server.opened).toEqual(["https://claude.ai/oauth"]);
  await userEvent.type(page.getByLabelText("Paste the code Claude gives you"), "abc#def{Enter}");
  expect(server.sent.at(-1)).toEqual({
    what: "code",
    input: {
      instanceId: BOTS_SIGN_IN_INSTANCE_IDS.claude,
      flowId: "f1",
      callbackUrl: "abc#def",
    },
  });

  await says(signedIn({ ...none, claude: "connected" }));
  await expect.element(title("Connect Codex for your bots")).toBeVisible();
  await auth("codex", {
    phase: "waiting",
    flowId: "f2",
    interaction: {
      type: "deviceCode",
      id: "i",
      url: "https://auth.openai.com/device",
      userCode: "ABCD-1234",
    },
  });
  await expect.element(page.getByText("ABCD-1234")).toBeVisible();
  await press("Copy the code and open Codex");
  await expect.element(page.getByText("Finish in your browser")).toBeVisible();

  await says(signedIn({ gitHub: "notConnected" }));
  await expect.element(title("Connect GitHub for your bots")).toBeVisible();
  await says(signedIn({}));
  await expect
    .element(
      page.getByText(/^From their next turn.*nothing more, except for what they started before\.$/),
    )
    .toBeVisible();
  await expect
    .element(
      page.getByText(/A bot already at work moves.*What it started before keeps your account/),
    )
    .toBeVisible();
  await press("Done");
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  // The button that opened the window is gone: focus stays on the page.
  await expect.element(screen.getByText("Your apps are protected")).toHaveFocus();
});

it("names what is missing and the bots it stops, and comes back to it", async () => {
  const state = signedIn({ codex: "notConnected" });
  await using screen = await show(state);
  await expect.element(screen.getByText(/connection to Codex is missing.*Milo/)).toBeVisible();
  await press("Connect");
  await expect.element(page.getByText(/^Codex is missing.*Milo\.$/)).toBeVisible();
  await expect
    .element(
      page.getByText(/A bot already at work moves.*What it started before keeps your account/),
    )
    .toBeVisible();
  await press("Connect Codex");
  await expect.element(title("Connect Codex for your bots")).toBeVisible();
  await press("Later");
  await press("Finish without Codex");
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  await expect.element(button("Connect")).toHaveFocus();
});

/** On, in a place where it doesn't hold. */
const notHeld = (given: Parameters<typeof signedIn>[0]) => {
  const state = signedIn(given);
  return { ...state, setup: { ...state.setup, turnOn: "none" as const, holds: false } };
};

it("still warns of full access where protection is on but doesn't hold", async () => {
  await using screen = await show(notHeld({ claude: "notConnected" }));
  await expect.element(screen.getByText(/^Hugo works in Full access/)).toBeVisible();
  await expect.element(screen.getByText(/is missing/)).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button")).not.toBeInTheDocument();
});

it("never calls the apps protected there, with a sign-in missing or with all of them", async () => {
  await using _screen = await show(notHeld({ claude: "notConnected" }), {
    bots: [bot(hugo, "auto-accept-edits")],
  });
  await press("Connect");
  await expect.element(title("Your apps are not protected")).toBeVisible();
  await expect.element(page.getByText(/^Protection doesn’t hold in WSL/)).toBeVisible();
  await expect.element(button("Connect Claude")).toBeVisible();
  await says(notHeld({}));
  await expect.element(title("Your apps are not protected")).toBeVisible();
  await expect.element(page.getByText(/^Protection doesn’t hold in WSL/)).toBeVisible();
  await expect.element(page.getByText("Your apps are protected")).not.toBeInTheDocument();
});

it("speaks of both agents when neither is connected", async () => {
  await using _screen = await show(signedIn({ claude: "notConnected", codex: "notConnected" }));
  await press("Connect");
  await expect
    .element(page.getByText(/^Claude and Codex are missing\. Until they are connected/))
    .toBeVisible();
});

it.each([
  ["refused", /The password was not given/, false],
  ["notAllowed", /did not accept that password/, true],
  ["noAnswer", /within ten minutes/, false],
  ["download", /could not be downloaded/, true],
  ["failed", /could not set protection up/, true],
] as const)("after %s, says it and can try again", async (reason, text, copies) => {
  await using _screen = await show(protection());
  await openDialog();
  const detail = "exit 1: useradd";
  const failed = { reason, detail, at: "2026-12-29T20:00:00.000Z" };
  await says(protection({ setup: { failure: failed } }));
  await expect.element(title("Your apps are not protected")).toHaveFocus();
  await expect.element(page.getByText(text)).toBeVisible();
  await expect.element(page.getByText(detail)).not.toBeInTheDocument();
  if (copies) {
    await expect.element(button("Copy the details for support")).toBeVisible();
  }
  await press("Try again");
  await expect.element(title("Getting ready")).toBeVisible();
  expect(asked()).toEqual(["turn-on"]);
  // A second refusal is told too.
  await says(protection({ setup: { failure: { ...failed, at: "2026-12-29T20:01:00.000Z" } } }));
  await expect.element(title("Your apps are not protected")).toBeVisible();
});

it("shows the command that closes a home folder every account can open", async () => {
  await using _screen = await show(protection());
  await openDialog();
  const closeHome = "chmod o-rwx /home/me";
  const failure = { reason: "failed", detail: "open", at: "2026-12-29T20:00:00.000Z" } as const;
  await says(protection({ setup: { failure: { ...failure, closeHome } } }));
  await expect.element(page.getByText(/can open your home folder/)).toBeVisible();
  await expect.element(page.getByText(closeHome)).toBeVisible();
  await expect.element(button("Copy the command")).toBeVisible();
  await expect.element(button("Copy the details for support")).not.toBeInTheDocument();
});

it("gives up when closed before the password, not after", async () => {
  await using _screen = await show(protection());
  await openDialog();
  await says(protection({ setup: { step: "password" } }));
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  expect(asked()).toEqual(["cancel"]);
  await says(protection({ setup: { step: "applying" } }));
  await openDialog();
  await expect.element(title("Protecting your apps")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  expect(asked()).toEqual(["cancel"]);
});

it("says that nothing started when the server doesn't take it", async () => {
  await using _screen = await show(protection());
  await openDialog();
  server.refuses = true;
  await userEvent.click(page.getByRole("dialog").getByRole("button", { name: "Protect my apps" }));
  await expect.element(alert(/Nothing changed/)).toBeVisible();
});

it("gives the command where no window can ask for the password, then goes on", async () => {
  await using _screen = await show(
    protection({ setup: { turnOn: "command", command: "yunoo protect --base-dir '/srv/y'" } }),
  );
  await openDialog();
  await expect.element(page.getByText("yunoo protect --base-dir '/srv/y'")).toBeVisible();
  await expect.element(button("Copy the command")).toBeVisible();
  await says(signedIn({ claude: "checking", codex: "checking", gitHub: "checking" }));
  await expect.element(title("Connect Claude for your bots")).toBeVisible();
  expect(asked()).toEqual([]);
});

it("tells before anything changes which bots won't start", async () => {
  await using _screen = await show(
    protection({
      blocked: [
        { ...juno, reason: "signIn", detail: "ANTHROPIC_API_KEY" },
        { ...milo, reason: "agent", detail: "gemini" },
      ],
      leftOut: [{ ...hugo, settings: ["HTTP_PROXY"] }],
      unread: ["kiki"],
    }),
  );
  await openDialog();
  await expect.element(page.getByText(/Will not start: Juno\..*API key/)).toBeVisible();
  await expect.element(page.getByText(/Will not start: Milo\./)).toBeVisible();
  await expect.element(page.getByText(/settings \(HTTP_PROXY\): Hugo/)).toBeVisible();
  await expect.element(page.getByText(/file of kiki/)).toBeVisible();
});

it("leads to the old tasks a bot may have written, only when there are some", async () => {
  await using _screen = await show(protection({ unsignedTasks: [] }));
  await openDialog();
  await expect.element(page.getByText(/Scheduled tasks/)).not.toBeInTheDocument();
  await says(
    protection({ unsignedTasks: [{ id: AutomationId.make("a1"), name: "Evening report" }] }),
  );
  await expect.element(page.getByText(/still run under your account/)).toBeVisible();
  await expect
    .element(page.getByRole("link", { name: "Evening report" }))
    .toHaveAttribute("href", "/automations/here/a1");
});

it("says why a sign-in failed only to whoever helps, and starts it again", async () => {
  await using _screen = await show(signedIn({ gitHub: "notConnected", codex: "notConnected" }));
  await press("Connect");
  await press("Connect Codex");
  await auth("codex", { phase: "failed", flowId: "f", message: "spawn ENOENT" });
  await expect.element(alert(/Codex could not be connected/)).toBeVisible();
  await expect.element(page.getByText("spawn ENOENT")).not.toBeInTheDocument();
  await expect.element(button("Copy the details for support")).toBeVisible();
  await press("Connect Codex");
  expect(asked()).toEqual(["sign-in"]);
});

import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { NewBotPage } from "./NewBotPage";

const Box = vi.hoisted(() => (props: { readonly children?: ReactNode }) => props.children);
const state = vi.hoisted(() => ({
  form: {} as object,
  submit: vi.fn(),
  goBack: vi.fn(),
  dispatch: vi.fn(),
}));

vi.mock("react-native", () => ({ Keyboard: { dismiss: () => {} }, View: Box }));
vi.mock("@react-navigation/native", () => ({
  StackActions: { push: (name: string) => name },
  useNavigation: () => ({ goBack: state.goBack, dispatch: state.dispatch }),
}));
vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  const sourceGT = await gt.getGT();
  return { ...gt, useGT: () => sourceGT };
});
vi.mock("../../components/Bouille", () => ({ Bouille: () => null }));
vi.mock("../../components/ui/Menu", () => ({ Menu: Box }));
vi.mock("../../features/bots/useNewBotForm", () => ({ useNewBotForm: () => state.form }));
vi.mock("../NdRow", () => ({ NdRow: () => null }));
vi.mock("../NdText", () => ({ NdText: Box }));
vi.mock("../NdPill", () => ({
  NdPill: (props: {
    readonly label: string;
    readonly disabled?: boolean;
    readonly onPress: () => void;
  }) => (
    <button type="button" disabled={props.disabled} onClick={props.onPress}>
      {props.label}
    </button>
  ),
}));
vi.mock("./BotFormPage", () => ({
  BotFormPage: (props: { readonly actions: ReactNode }) => props.actions,
}));

/** The pills of the page for a form in this state, a greyed one in brackets. */
async function pills(form: object) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.form = {
    trimmedName: "Basile",
    look: {},
    options: [],
    space: null,
    groups: [],
    group: null,
    busy: false,
    created: false,
    mayExist: false,
    error: null,
    canSubmit: true,
    submit: state.submit,
    ...form,
  };
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <NewBotPage route={{ key: "new", name: "NewBotPage", params: undefined } as never} />,
    ),
  );
  const buttons = [...container.querySelectorAll("button")];
  return {
    labels: buttons.map((button) =>
      button.disabled ? `(${button.textContent})` : button.textContent,
    ),
    press: (label: string) =>
      act(async () => buttons.find((button) => button.textContent === label)!.click()),
    [Symbol.asyncDispose]: () => act(async () => root.unmount()),
  };
}

it("creates a bot once it has a name", async () => {
  await using unnamed = await pills({ trimmedName: "" });
  expect(unnamed.labels).toEqual(["(Create the bot)"]);
  await using named = await pills({});
  expect(named.labels).toEqual(["Create Basile"]);
  await named.press("Create Basile");
  expect(state.submit).toHaveBeenCalledOnce();
});

it("shows the team before another try when the bot may exist already", async () => {
  await using page = await pills({ mayExist: true, error: "No confirmation" });
  expect(page.labels).toEqual(["See the team", "Try again"]);
  await page.press("See the team");
  expect(state.dispatch).toHaveBeenCalledWith("ListTeam");
});

it("only leaves once the bot is created, even without its group", async () => {
  await using page = await pills({ created: true, canSubmit: false, error: "Not placed" });
  expect(page.labels).toEqual(["Done"]);
  await page.press("Done");
  expect(state.goBack).toHaveBeenCalledOnce();
});

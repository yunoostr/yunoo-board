import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  environmentCount: 0,
  stackIndex: 0,
  dispatch: vi.fn(),
}));

vi.mock("@react-navigation/native", () => ({
  StackActions: { popToTop: () => ({ type: "POP_TO_TOP" }) },
  useNavigation: () => ({
    dispatch: harness.dispatch,
    getState: () => ({ index: harness.stackIndex }),
  }),
}));
vi.mock("../../state/workspace", () => ({
  useWorkspaceEnvironments: () => ({ length: harness.environmentCount }),
}));
vi.mock("./useShowsWelcome", () => ({ useShowsWelcome: () => harness.environmentCount === 0 }));
vi.mock("./WelcomeScreen", () => ({ WelcomeScreen: () => <i data-welcome /> }));
vi.mock("../layout/workspace/WorkspaceRootScreen", () => ({
  WorkspaceRootScreen: () => <i data-workspace />,
}));

import { WorkspaceHomeScreen } from "./WorkspaceHomeScreen";

function mount(environmentCount: number, stackIndex = 0) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  harness.environmentCount = environmentCount;
  harness.stackIndex = stackIndex;
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = () => act(() => root.render(<WorkspaceHomeScreen />));
  render();
  const setEnvironmentCount = (count: number) => {
    harness.environmentCount = count;
    render();
  };
  return { container, setEnvironmentCount, unmount: () => act(() => root.unmount()) };
}

beforeEach(() => harness.dispatch.mockReset());

it("pops the stack once when the last environment is removed above Home", () => {
  const { container, setEnvironmentCount, unmount } = mount(1, 1);
  try {
    expect(container.querySelector("[data-workspace]")).not.toBeNull();
    setEnvironmentCount(0);
    expect(harness.dispatch).toHaveBeenCalledTimes(1);
    expect(harness.dispatch).toHaveBeenCalledWith({ type: "POP_TO_TOP" });
    expect(container.querySelector("[data-welcome]")).not.toBeNull();
    setEnvironmentCount(0);
    expect(harness.dispatch).toHaveBeenCalledTimes(1);
  } finally {
    unmount();
  }
});

it("does not pop when Home is the only screen", () => {
  const { setEnvironmentCount, unmount } = mount(1, 0);
  try {
    setEnvironmentCount(0);
    expect(harness.dispatch).not.toHaveBeenCalled();
  } finally {
    unmount();
  }
});

it("does not pop on the first render without environments", () => {
  const { unmount } = mount(0, 1);
  try {
    expect(harness.dispatch).not.toHaveBeenCalled();
  } finally {
    unmount();
  }
});

it("does not pop while the catalog loads from none to some environments", () => {
  const { setEnvironmentCount, unmount } = mount(0, 1);
  try {
    setEnvironmentCount(2);
    setEnvironmentCount(3);
    expect(harness.dispatch).not.toHaveBeenCalled();
  } finally {
    unmount();
  }
});

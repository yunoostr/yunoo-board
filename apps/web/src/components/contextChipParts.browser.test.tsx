import { describe, expect, it } from "vite-plus/test";

import "~/index.css";
import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { FileChip, PullRequestChip } from "./contextChipParts";

describe("FileChip", () => {
  it("previews a local SVG from a data URL, like archive images", async () => {
    const file = new File(
      ['<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>'],
      "logo.svg",
      {
        type: "image/svg+xml",
      },
    );
    await using screen = await render(
      <AppAtomRegistryProvider>
        <FileChip
          name="logo.svg"
          size="1 KB"
          isVideo={false}
          theme="light"
          accessibleLabel="logo.svg"
          tooltip="logo.svg"
          svgPreview={{ file }}
        />
      </AppAtomRegistryProvider>,
    );
    await expect
      .poll(() => screen.container.querySelector("img")?.getAttribute("src") ?? "")
      .toMatch(/^data:image\/svg\+xml;base64,/);
  });
});

const chip = (url: string) => (
  <PullRequestChip
    metadata={{
      number: 45,
      title: "Opening hours",
      url,
      headBranch: "hours",
      baseBranch: "main",
      state: "merged",
      isDraft: false,
    }}
    environmentId={null}
    projectId={undefined}
    label="#45"
    kindLabel="Pull request"
    kind="pr-merged"
    onOpen={() => {}}
  />
);

it.each([
  { url: "https://github.com/acme/site/pull/45", name: "Opening hours" },
  { url: "https://code.example/acme/site/pull/45", name: "code.example" },
  { url: "https://github.com/acme/site/pull/46", name: "github.com" },
  { url: "https://github.com.code.example/acme/site/pull/45", name: "github.com.code.example" },
])("names a pull request only on a known host: $url as $name", async ({ url, name }) => {
  await using screen = await render(<AppAtomRegistryProvider>{chip(url)}</AppAtomRegistryProvider>);
  await expect
    .element(screen.getByRole("button"))
    .toHaveAccessibleName(`Open Pull request #45: ${name}`);
  await expect.element(screen.getByRole("button")).toHaveTextContent(`${name}#45`);
});

import { describe, expect, it } from "vite-plus/test";

import {
  parseTanStackSourceRemote,
  repositoryAnswering,
  tanStackSourceRepositoryPath,
} from "./tanStackSourceHosts.ts";

describe("tanStackSourceRepositoryPath", () => {
  it.each([
    ["@acme/web", "acme/web"],
    ["/@acme/web.git/", "acme/web"],
    ["acme/..", null],
  ])("reads %s as %s", (path, repository) => {
    expect(tanStackSourceRepositoryPath(path)).toBe(repository);
  });
});

describe("repositoryAnswering", () => {
  it.each([
    ["repos/acme/web/issues/3", "acme/web"],
    ["repos/%40acme/web/issues/3?cursor=t2", "acme/web"],
    ["repos/acme/web/pulls/3", null],
    ["repos/acme/web/issues/3/comments", null],
    ["repositories/12/issues/3", null],
  ])("reads whose issue %s is as %s", (path, repository) => {
    expect(repositoryAnswering(`https://source.tanstack.com/api/v1/${path}`, "issues")).toBe(
      repository,
    );
  });
});

describe("parseTanStackSourceRemote", () => {
  it.each(["https://source.tanstack.com/@tanstack/ai.git"])("resolves the clone URL %s", (url) => {
    expect(parseTanStackSourceRemote(url)).toEqual({
      host: "source.tanstack.com",
      repository: "tanstack/ai",
    });
  });
});

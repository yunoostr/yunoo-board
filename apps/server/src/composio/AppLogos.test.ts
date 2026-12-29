import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";

import * as ServerConfig from "../config.ts";
import * as AppLogos from "./AppLogos.ts";
import * as ComposioClient from "./ComposioClient.ts";

const SVG = `<svg xmlns="http://www.w3.org/2000/svg"/>`;
const LOGO = "https://logos.composio.dev/api/notion";

/** The hosts of the logos: what each address answers, and what was asked. */
class FakeHosts {
  answers: Record<string, () => Response> = { [LOGO]: () => new Response(SVG) };
  online = true;
  readonly asked: Array<string> = [];
  readonly headers: Array<Readonly<Record<string, string | undefined>>> = [];

  readonly client = HttpClient.make((request, url) => {
    this.asked.push(url.href);
    this.headers.push(request.headers);
    return this.online
      ? Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            this.answers[url.href]?.() ?? new Response(null, { status: 404 }),
          ),
        )
      : Effect.fail(
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({ request }),
          }),
        );
  });
}

const services = Layer.fresh(
  ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-logos-" }),
).pipe(Layer.provideMerge(NodeServices.layer));
const catalog = Layer.mock(ComposioClient.ComposioClient)({
  connected: () => true,
  apps: Effect.succeed(
    [
      { slug: "notion", logo: LOGO },
      { slug: "_8x8_connect", logo: "https://logos.composio.dev/api/8x8" },
      { slug: "nologo", logo: null },
      { slug: "../notion", logo: LOGO },
    ].map(({ slug, logo }, rank) => ({
      slug,
      name: slug,
      description: "",
      logo,
      darkLogo: false,
      categories: [],
      rank,
      connection: "managed" as const,
    })),
  ),
});
/** A new server each time, over one data directory. */
const read = (hosts: FakeHosts, ...slugs: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const logos = yield* AppLogos.AppLogos;
    return yield* Effect.forEach(slugs, (slug) => logos.read(slug));
  }).pipe(
    Effect.provide(
      AppLogos.layer.pipe(
        Layer.provide(Layer.merge(catalog, Layer.succeed(HttpClient.HttpClient, hosts.client))),
      ),
    ),
  );
const typeOf = (logo: AppLogos.AppLogo | null | undefined) => logo?.mimeType ?? null;

it.effect("fetches a logo once, without a key, and shows it later without network", () => {
  const hosts = new FakeHosts();
  return Effect.gen(function* () {
    const [first] = yield* read(hosts, "notion", "notion");
    assert.strictEqual(typeOf(first), "image/svg+xml");
    assert.deepStrictEqual(hosts.asked, [LOGO]);
    assert.notProperty(hosts.headers[0], "x-api-key");

    hosts.online = false;
    const [later] = yield* read(hosts, "notion");
    assert.strictEqual(new TextDecoder().decode(later!.bytes), SVG);
    assert.strictEqual(hosts.asked.length, 1);
  }).pipe(Effect.provide(services));
});

it.effect("asks for nothing outside the catalog, and never uses a slug as a path", () => {
  const hosts = new FakeHosts();
  return Effect.gen(function* () {
    assert.deepStrictEqual(yield* read(hosts, "unknown", "nologo", "../notion", "", "a/b"), [
      null,
      null,
      null,
      null,
      null,
    ]);
    assert.deepStrictEqual(hosts.asked, []);
  }).pipe(Effect.provide(services));
});

it.effect("follows a redirect within Composio's hosts only", () => {
  const hosts = new FakeHosts();
  const to = (location: string) => () => new Response(null, { status: 302, headers: { location } });
  return Effect.gen(function* () {
    hosts.answers = {
      [LOGO]: to("https://cdn.composio.dev/notion.svg"),
      "https://cdn.composio.dev/notion.svg": () => new Response(SVG),
      "https://logos.composio.dev/api/8x8": to("https://composio.dev.example.com/8x8.svg"),
      "https://composio.dev.example.com/8x8.svg": () => new Response(SVG),
    };
    const [notion, eight] = yield* read(hosts, "notion", "_8x8_connect");
    assert.strictEqual(typeOf(notion), "image/svg+xml");
    assert.isNull(eight);
    assert.notInclude(hosts.asked, "https://composio.dev.example.com/8x8.svg");
  }).pipe(Effect.provide(services));
});

it.effect("refuses what is not an image, whatever it says it is, and what is too large", () => {
  const hosts = new FakeHosts();
  return Effect.gen(function* () {
    for (const body of [
      "<!doctype html><html><svg></svg></html>",
      "not an image",
      SVG + " ".repeat(201 * 1024),
      "",
    ]) {
      hosts.answers = {
        [LOGO]: () => new Response(body, { headers: { "content-type": "image/svg+xml" } }),
      };
      assert.deepStrictEqual(yield* read(hosts, "notion"), [null]);
    }
  }).pipe(Effect.provide(services));
});

it.effect("waits before asking again for a logo that did not come", () => {
  const hosts = new FakeHosts();
  hosts.online = false;
  return Effect.gen(function* () {
    const logos = yield* AppLogos.AppLogos;
    assert.isNull(yield* logos.read("notion"));
    hosts.online = true;
    assert.isNull(yield* logos.read("notion"));
    assert.strictEqual(hosts.asked.length, 1);
    yield* TestClock.adjust("11 minutes");
    assert.strictEqual(typeOf(yield* logos.read("notion")), "image/svg+xml");
  }).pipe(
    Effect.provide(
      AppLogos.layer.pipe(
        Layer.provide(Layer.merge(catalog, Layer.succeed(HttpClient.HttpClient, hosts.client))),
        Layer.provide(services),
      ),
    ),
  );
});

it.effect("asks for the catalog once for all the logos of a page while Composio is down", () => {
  let asked = 0;
  let reason: "unavailable" | "no-key" = "unavailable";
  const down = Layer.mock(ComposioClient.ComposioClient)({
    connected: () => true,
    apps: Effect.suspend(() => {
      asked++;
      return Effect.fail(new ComposioClient.ComposioError({ reason }));
    }),
  });
  return Effect.gen(function* () {
    const logos = yield* AppLogos.AppLogos;
    const page = Effect.forEach(["notion", "gmail", "slack", "figma"], (slug) => logos.read(slug), {
      concurrency: "unbounded",
    });
    assert.deepStrictEqual(yield* page, [null, null, null, null]);
    assert.strictEqual(asked, 1);
    yield* TestClock.adjust("2 minutes");
    yield* page;
    assert.strictEqual(asked, 2);

    // Without a key nothing is waited for, and the next logo finds one that was just saved.
    reason = "no-key";
    yield* TestClock.adjust("2 minutes");
    yield* page;
    assert.strictEqual(asked, 6);
  }).pipe(
    Effect.provide(
      AppLogos.layer.pipe(
        Layer.provide(
          Layer.merge(down, Layer.succeed(HttpClient.HttpClient, new FakeHosts().client)),
        ),
        Layer.provide(services),
      ),
    ),
  );
});

it("tells an image by its first bytes", () => {
  const bytes = (...head: ReadonlyArray<number>) => Uint8Array.from([...head, 0, 0, 0, 0, 0, 0]);
  assert.strictEqual(AppLogos.logoMimeType(bytes(0x89, 0x50, 0x4e, 0x47)), "image/png");
  assert.strictEqual(AppLogos.logoMimeType(bytes(0xff, 0xd8, 0xff)), "image/jpeg");
  assert.strictEqual(AppLogos.logoMimeType(new TextEncoder().encode("GIF89a")), "image/gif");
  assert.strictEqual(
    AppLogos.logoMimeType(new TextEncoder().encode("RIFF0000WEBPVP8 ")),
    "image/webp",
  );
  assert.strictEqual(
    AppLogos.logoMimeType(new TextEncoder().encode(`<?xml version="1.0"?>\n${SVG}`)),
    "image/svg+xml",
  );
  assert.isNull(AppLogos.logoMimeType(new Uint8Array()));
});

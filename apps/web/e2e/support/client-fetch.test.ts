// SPDX-License-Identifier: AGPL-3.0-only

// How the browser suite tells the generated client's fetch from another one
// (client-fetch.ts, issue #260), in Node, whose stacks are V8's as
// Chromium's are. The client is built by Vite as the web app is, and runs
// behind the init script's wrapper. A build that writes the client's call in
// another form fails here first, not at the end of a compose run.

import { runInThisContext } from "node:vm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { build, defaultClientConditions } from "vite";
import { CALLER_HEADER, clientCalls, isFromClient, markFetches, type FoundCalls } from "./client-fetch.ts";

const SITE = "https://install.example";
const FILE = `${SITE}/assets/index-MadeUp01.js`;

/** What the page runs: the client, as apps/web/src/api/client.ts makes it, and a fetch written by hand in the same file, with the client's own init. */
const ENTRY = `
import { createClient } from "@nortfox/client";
const client = createClient({ baseUrl: "" });
showPage({
  client: () => client.getSession(),
  write: () => client.selectCompany({ companyId: "made-up" }, { idempotencyKey: "made-up-key" }),
  byHand: () => fetch("/v1/session", { method: "GET", headers: { accept: "application/json" } }),
});
`;

interface MadeUpPage {
  readonly client: () => Promise<unknown>;
  readonly write: () => Promise<unknown>;
  readonly byHand: () => Promise<unknown>;
}

/** The page's one file, as the build writes it. */
let text = "";

/** Each request that left the page: its address and its headers. */
let sent: { readonly input: string; readonly headers: Headers }[] = [];

const read = (): Promise<string> => Promise.resolve(text);
const caller = (): string | undefined => sent.at(-1)?.headers.get(CALLER_HEADER) ?? undefined;

beforeAll(async () => {
  const output = await build({
    configFile: false,
    logLevel: "error",
    resolve: { conditions: ["@nortfox/source", ...defaultClientConditions] },
    build: { write: false, target: ["chrome111", "edge111", "safari16.4", "firefox128"], rolldownOptions: { input: "made-up-page", output: { format: "iife" } } },
    plugins: [
      {
        name: "made-up-page",
        resolveId: { order: "pre", handler: (id) => (id === "made-up-page" ? `${import.meta.dirname}/made-up-page.js` : undefined) },
        load: (id) => (id.endsWith("made-up-page.js") ? ENTRY : undefined),
      },
    ],
  });
  text = [output].flat().flatMap((one) => ("output" in one ? one.output : [])).flatMap((file) => (file.type === "chunk" ? [file.code] : [])).join("");
});

beforeEach(() => {
  sent = [];
  vi.stubGlobal("origin", SITE);
  vi.stubGlobal("location", new URL(`${SITE}/login`));
  vi.stubGlobal("document", { baseURI: `${SITE}/login` });
  vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) => {
    sent.push({ input: input instanceof Request ? input.url : String(input), headers: new Headers(init?.headers) });
    return Promise.resolve(Response.json({}));
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The page's code, which runs in its file behind the wrapper. */
function open(): MadeUpPage {
  const show = vi.fn<(page: MadeUpPage) => void>();
  vi.stubGlobal("showPage", show);
  markFetches(CALLER_HEADER);
  runInThisContext(text, { filename: FILE });
  const [page] = show.mock.lastCall ?? [];
  if (page === undefined) {
    throw new Error("The built page ran, and showed nothing.");
  }
  return page;
}

describe("the client's fetch, as the build writes it", () => {
  it("is one place in the file, and each call of the client comes from it, a write too, with the headers that the client gives", async () => {
    const page = open();
    expect(clientCalls(FILE, text)).toHaveLength(1);
    await page.client();
    expect(caller()).toBe(clientCalls(FILE, text)[0]);
    expect(await isFromClient(caller(), SITE, read, new Map())).toBe(true);
    await page.write();
    expect(await isFromClient(caller(), SITE, read, new Map())).toBe(true);
    expect(sent.map(({ input }) => input)).toEqual(["/v1/session", "/v1/session/company"]);
    expect(Object.fromEntries(sent[1]?.headers ?? [])).toEqual({
      accept: "application/json",
      "content-type": "application/json",
      "idempotency-key": "made-up-key",
      [CALLER_HEADER]: caller(),
    });
  });

  it("is told from a fetch written by hand in the client's own file, with the client's own headers", async () => {
    await open().byHand();
    expect(caller()).toMatch(/^https:\/\/install\.example\/assets\/index-MadeUp01\.js:\d+:\d+$/);
    expect(await isFromClient(caller(), SITE, read, new Map())).toBe(false);
  });

  it("is told from a fetch in code of no file, such as a string's, or in a file of another site, and from a request that no wrapper marked, for which it reads no file", async () => {
    const reads = vi.fn(read);
    open();
    // The page's evaluate runs its code so too, whose place names no file at its end.
    await (runInThisContext('fetch("/v1/session")', { filename: "eval at evaluate (:303:30), <anonymous>" }) as Promise<unknown>);
    expect(caller()).toBe("code in no file");
    expect(await isFromClient(caller(), SITE, reads, new Map())).toBe(false);
    expect(await isFromClient(undefined, SITE, reads, new Map())).toBe(false);
    // A file of another site, which the fixture never asks for.
    expect(await isFromClient(clientCalls("https://other.example/client.js", text)[0], SITE, reads, new Map())).toBe(false);
    expect(reads).not.toHaveBeenCalled();
  });
});

describe("the search of a file for the client's place", () => {
  it("is made once for a file, however many requests name it", async () => {
    const page = open();
    const reads = vi.fn(read);
    const found: FoundCalls = new Map();
    await page.client();
    expect(await Promise.all([isFromClient(caller(), SITE, reads, found), isFromClient(caller(), SITE, reads, found)])).toEqual([true, true]);
    await page.byHand();
    expect(await isFromClient(caller(), SITE, reads, found)).toBe(false);
    await page.write();
    expect(await isFromClient(caller(), SITE, reads, found)).toBe(true);
    expect(reads.mock.calls).toEqual([[FILE]]);
    // What is kept is the place that was found, not the file's text.
    expect([...found.keys()]).toEqual([FILE]);
    expect(await found.get(FILE)).toEqual(clientCalls(FILE, text));
  });
});

describe("the wrapper", () => {
  it("keeps the headers of a Request, and those of its init in their place, as fetch does", async () => {
    open();
    await fetch(new Request(`${SITE}/v1/session`, { headers: { accept: "text/plain" } }));
    expect(sent.at(-1)?.headers.get("accept")).toBe("text/plain");
    await fetch(new Request(`${SITE}/v1/session`, { headers: { accept: "text/plain" } }), { headers: { "accept-language": "sv" } });
    expect(Object.fromEntries(sent.at(-1)?.headers ?? [])).toEqual({ "accept-language": "sv", [CALLER_HEADER]: caller() });
  });

  it("reads an address as the page's own fetch does, also in a frame or a window of about:blank, whose own address is no base for one", async () => {
    open();
    vi.stubGlobal("location", new URL("about:blank"));
    await fetch("/v1/session");
    expect(sent.at(-1)?.input).toBe("/v1/session");
    // Marked, though this file has no address of a site.
    expect(caller()).toBe("code in no file");
    // A page may name another base for its addresses, and then the request goes there.
    vi.stubGlobal("document", { baseURI: "https://other.example/" });
    await fetch("/v1/session");
    expect(caller()).toBeUndefined();
  });

  it("hands an address that it cannot read to the page's own fetch, which refuses it, and throws nothing itself", async () => {
    open();
    await fetch("https://");
    expect(sent.at(-1)?.input).toBe("https://");
    expect(caller()).toBeUndefined();
  });

  it("leaves a request to another origin as it is", async () => {
    open();
    await fetch("https://other.example/v1/session", { headers: { accept: "text/plain" } });
    await fetch(new Request("https://other.example/v1/session"));
    expect(sent.map(({ headers }) => Object.fromEntries(headers))).toEqual([{ accept: "text/plain" }, {}]);
  });
});

describe("the client's place in a file", () => {
  const CLIENT = "function a(b){let c=b.fetch??((d,e)=>fetch(d,e)),f=b.baseUrl.replace(/x/,``);return c}";

  it("is its line and its column, after each kind of line end that V8 counts", () => {
    const column = CLIENT.indexOf("fetch(d") + 1;
    expect(clientCalls(FILE, CLIENT)).toEqual([`${FILE}:1:${String(column)}`]);
    expect(clientCalls(FILE, `let g;\r\nlet h=\`\u2028\`;\n${CLIENT}`)).toEqual([`${FILE}:4:${String(column)}`]);
  });

  it("is none for a default fetch of other code, and a file with two clients is not trusted", async () => {
    expect(clientCalls(FILE, "let c=b.fetch??((d,e)=>fetch(d,e)),f=b.url")).toEqual([]);
    const two = `${CLIENT}\n${CLIENT}`;
    const [first] = clientCalls(FILE, two);
    expect(clientCalls(FILE, two)).toHaveLength(2);
    expect(await isFromClient(first, SITE, () => Promise.resolve(two), new Map())).toBe(false);
    expect(await isFromClient(first, SITE, () => Promise.resolve(CLIENT), new Map())).toBe(true);
  });
});

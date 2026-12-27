// SPDX-License-Identifier: AGPL-3.0-only

// How the fixture tells the generated client's fetch from another one
// (issue #260). The browser says of a request only that a fetch made it. So
// an init script puts a wrapper in place of each page's fetch, and of each
// frame's, before the page's own scripts run. On a request to the site's
// origin the wrapper writes, in a header, where in the page's code it was
// called: the file, the line and the column, as Chromium gives them in an
// error's stack.
//
// The client calls the page's fetch in one place, createSend in
// packages/client/src/runtime.ts. The fixture finds that place in the file
// as the install serves it, and takes a request from there alone. So a
// fetch written anywhere else fails its test, in the client's own file and
// with the client's own headers too, and so does one that no wrapper
// marked, such as a dedicated worker's. No code of the app knows of this.
//
// That holds for the requests that Chromium tells the suite of, which are
// not all. These were tried, and are missing: a shared worker's requests;
// the module that a worklet loads, a paint worklet's or an audio worklet's;
// and what a page sends as it goes away, in pagehide or in the
// visibilitychange before it: a fetch, a beacon, an image. The server gets
// such a request, and no test fails. There lint alone holds the rule:
// nortfox/no-way-to-server (eslint.config.js) refuses each of them in the
// source of apps/web and packages/ui. A download by a link is told in
// another way, and the fixture refuses it.
//
// The build may one day write that place in another form. Then the fixture
// finds none, and every test fails, never the other way round:
// client-fetch.test.ts builds the client and says so first.

/** The header that says where the page's code called fetch. Only the suite's pages send it. */
export const CALLER_HEADER = "x-nortfox-suite-caller";

/**
 * The init script: it puts the wrapper in place of the page's fetch. It runs
 * in the page, so it uses nothing of this file.
 */
export function markFetches(header: string): void {
  const send = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    // As fetch itself does, against the document's base: a frame or a window of about:blank has the base and the origin of the page that
    // opened it, not its own address's. An address that cannot be read goes to fetch as it is, which refuses it. The wrapper must not throw
    // here: the page's code could catch that, and with no request nothing would tell of the call.
    if (URL.parse(input instanceof Request ? input.url : input, document.baseURI)?.origin !== origin) {
      return send(input, init);
    }
    // The first line is the error's name, the second is this function, and the third is the code that called it.
    const caller = new Error().stack?.split("\n")[2] ?? "";
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set(header, /(https?:\/\/[^\s()]+:\d+:\d+)\)?$/.exec(caller)?.[1] ?? "code in no file");
    return send(input, { ...init, headers });
  };
}

/** The client's own call of the page's fetch, as the build writes it: `e.fetch??((e,t)=>fetch(e,t)),n=e.baseUrl.`. The match ends where the call starts. */
const CLIENT_CALL = /(?<![\w$])([\w$]+)\.fetch\?\?\(\(([\w$]+),([\w$]+)\)=>(?=fetch\(\2,\3\)\),[\w$]+=\1\.baseUrl\.)/g;

/** What ends a line for V8, which counts the lines of a stack. */
const LINE_END = /\r\n|[\n\r\u2028\u2029]/;

/** Each place in a file of the build where the client calls the page's fetch, as the wrapper writes it. */
export function clientCalls(file: string, text: string): string[] {
  return [...text.matchAll(CLIENT_CALL)].map((match) => {
    const lines = text.slice(0, match.index + match[0].length).split(LINE_END);
    return `${file}:${String(lines.length)}:${String((lines.at(-1) ?? "").length + 1)}`;
  });
}

/** The client's places in each file that a request has named. The caller keeps it, since a search of the app's file takes some 20 ms. */
export type FoundCalls = Map<string, Promise<readonly string[]>>;

/**
 * Whether a request comes from the client: its header names the one place in
 * its file where the client calls fetch. The file is one of the site, and
 * `read` gives it as the install serves it. A hashed file never changes, so
 * each is read and searched once, and `found` keeps its places.
 */
export async function isFromClient(caller: string | undefined, site: string, read: (file: string) => Promise<string>, found: FoundCalls): Promise<boolean> {
  const file = /^(https?:\/\/.+):\d+:\d+$/.exec(caller ?? "")?.[1];
  if (file === undefined || new URL(file).origin !== site) {
    return false;
  }
  const search = found.get(file) ?? read(file).then((text) => clientCalls(file, text));
  found.set(file, search);
  const calls = await search;
  return calls.length === 1 && calls[0] === caller;
}

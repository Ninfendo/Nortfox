// SPDX-License-Identifier: AGPL-3.0-only

import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import type { FontPin, FontPins } from "../names/font-files.ts";
import { readDist, webDistProblems, type Budgets, type Dist } from "./web-dist.ts";

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const sha256 = (data: Uint8Array): string => createHash("sha256").update(data).digest("hex");

/** A made-up font file: the guard reads only its name, its size and its hash. */
const LORA = bytes("made-up variable font, upright");

const pin = (path: string, data: Uint8Array): FontPin => ({
  line: 1,
  state: "present",
  path,
  bytes: data.length,
  sha256: sha256(data),
  upstream: "0".repeat(40),
  source: "https://example.com/font",
});

/** A second made-up font file, whose own name and its folder's begin alike only in "playfair". */
const PLAYFAIR = bytes("made-up variable font, roman");

const PINS: FontPins = new Map([
  ["packages/ui/fonts/lora/Lora-wght.woff2", pin("packages/ui/fonts/lora/Lora-wght.woff2", LORA)],
  ["packages/ui/fonts/playfair-display/PlayfairRomanVF.woff2", pin("packages/ui/fonts/playfair-display/PlayfairRomanVF.woff2", PLAYFAIR)],
]);

const BUDGETS: Budgets = { initialJs: 1000, initialCss: 500 };

const HTML = '<!doctype html><html lang="sv"><head><script type="module" crossorigin src="/assets/index-Ab12Cd34.js"></script><link rel="stylesheet" crossorigin href="/assets/index-Ef56Gh78.css"><link rel="icon" href="/favicon.svg"></head></html>';

/** A build that passes: the page, its first files, two fonts with their licences, and a font's CSS. */
function clean(): Map<string, Uint8Array> {
  return new Map([
    ["index.html", bytes(HTML)],
    ["favicon.svg", bytes("<svg/>".repeat(1000))],
    ["assets/index-Ab12Cd34.js", bytes("x".repeat(1000))],
    ["assets/index-Ef56Gh78.css", bytes("body{color:red}")],
    ["assets/inter-latin-wght-normal-Dx4kXJAl.woff2", bytes("woff2")],
    ["assets/inter-latin-ext-wght-normal-Q_9-zZ1a.woff2", bytes("woff2")],
    ["assets/noto-sans-latin-wght-normal-Rt5Yu7Io.woff2", bytes("woff2")],
    ["assets/instrument-serif-latin-400-normal-Kk3Ll4Mm.woff2", bytes("woff2")],
    ["assets/Lora-wght-Zz9Yy8Xx.woff2", LORA],
    ["assets/inter-B1c2D3e4.css", bytes('@font-face{src:url(/assets/inter-latin-wght-normal-Dx4kXJAl.woff2)format("woff2-variations")}')],
    ["licenses/fonts/inter.txt", bytes("licence")],
    ["licenses/fonts/noto-sans.txt", bytes("licence")],
    ["licenses/fonts/instrument-serif.txt", bytes("licence")],
    ["licenses/fonts/lora.txt", bytes("licence")],
  ]);
}

const problems = (dist: Dist): string[] => webDistProblems(dist, PINS, BUDGETS);

/** What the guard says of a first file that holds the operation map. */
const mapProblem = (path: string): string =>
  `${path} holds the client's operation map (packages/client/src/operation-map.ts): it loads with the frame, whose menu reads it, not with a file that index.html loads, which has no room for it.`;

describe("the web app's build guard", () => {
  it("passes a clean build", () => {
    expect(problems(clean())).toEqual([]);
  });

  it("fails a font without its licence, once", () => {
    const dist = clean();
    dist.delete("licenses/fonts/inter.txt");
    expect(problems(dist)).toEqual([
      "assets/inter-latin-wght-normal-Dx4kXJAl.woff2 is a font file with no licence beside it in the build: licenses/fonts/inter.txt is missing.",
    ]);
  });

  it("fails a font of packages/ui/fonts that differs from the committed file", () => {
    const dist = clean();
    dist.set("assets/Lora-wght-Zz9Yy8Xx.woff2", bytes("made-up variable font, upright, cut into a subset"));
    expect(problems(dist)).toEqual([
      "assets/Lora-wght-Zz9Yy8Xx.woff2 differs from packages/ui/fonts/lora/Lora-wght.woff2, which ships unchanged, byte for byte (D4).",
    ]);
  });

  it.each([
    ["lora-latin-wght-normal-Qq1Ww2Ee.woff2", "lora"],
    ["lora-latin-ext-400-normal-Qq1Ww2Ee.woff2", "lora"],
    ["Lora-Bold-Qq1Ww2Ee.ttf", "lora"],
    ["playfair-latin-wght-normal-Qq1Ww2Ee.woff2", "playfair-display"],
    ["playfair-display-latin-400-normal-Qq1Ww2Ee.woff2", "playfair-display"],
  ])("fails a file of a font that packages/ui/fonts holds, under another name, such as Fontsource's subset: %s", (file, id) => {
    const dist = clean();
    dist.set(`licenses/fonts/${id}.txt`, bytes("licence"));
    dist.set(`assets/${file}`, LORA.slice(0, 10));
    expect(problems(dist)).toEqual([`assets/${file} is a file of ${id}, which ships only as the files in packages/ui/fonts/${id}/ (D4).`]);
  });

  it.each(["cyrillic", "greek-ext", "vietnamese"])("fails a font file of the subset %s", (subset) => {
    const dist = clean();
    dist.set(`assets/inter-${subset}-wght-normal-Pp0Oo9Ii.woff2`, bytes("woff2"));
    expect(problems(dist)).toEqual([`assets/inter-${subset}-wght-normal-Pp0Oo9Ii.woff2 is a font file of the subset ${subset}. Only latin and latin-ext ship (plan 2.14).`]);
  });

  it("fails a font file that no font names, in any font format", () => {
    const dist = clean();
    dist.set("assets/Kilvant-Regular-Aa1Bb2Cc.ttf", bytes("ttf"));
    dist.set("assets/inter-latin-400-normal-Dd3Ee4Ff.woff", bytes("woff"));
    expect(problems(dist)).toEqual([
      "assets/Kilvant-Regular-Aa1Bb2Cc.ttf is a font file that no font of packages/ui names.",
      "assets/inter-latin-400-normal-Dd3Ee4Ff.woff is a .woff file. A font from Fontsource ships as WOFF2 only.",
    ]);
  });

  it.each([
    ["url(data:", "@font-face{src:url(data:font/woff2;base64,AAAA)}", "holds a data: URL, which the CSP refuses"],
    ["url( 'data:", ".x{background:url( 'data:image/png;base64,AAAA')}", "holds a data: URL, which the CSP refuses"],
    ["url(http", "@font-face{src:url(https://fonts.example.com/x.woff2)}", "loads from another site"],
    ["url(\"//", '.x{background:url("//cdn.example.com/x.png")}', "loads from another site"],
    ["@import of an https address", '@import "https://fonts.example.com/css";', "imports a stylesheet from another site"],
    ["@import url(http", "@import url(http://fonts.example.com/css);", "imports a stylesheet from another site"],
  ])("fails a CSS file with %s", (_case, css, why) => {
    const dist = clean();
    dist.set("assets/extra-Gg5Hh6Ii.css", bytes(css));
    expect(problems(dist)).toContain(`assets/extra-Gg5Hh6Ii.css ${why}.`);
  });

  it("fails a first file over its budget, and leaves the others alone", () => {
    const dist = clean();
    dist.set("assets/index-Ab12Cd34.js", bytes("x".repeat(1001)));
    dist.set("assets/index-Ef56Gh78.css", bytes("y".repeat(501)));
    dist.set("assets/later-Jj7Kk8Ll.js", bytes("z".repeat(5000)));
    expect(problems(dist)).toEqual([
      "assets/index-Ab12Cd34.js is 1001 bytes, over the budget of 1000 for a file that index.html loads.",
      "assets/index-Ef56Gh78.css is 501 bytes, over the budget of 500 for a file that index.html loads.",
    ]);
  });

  it.each(['{"me.page.title":"Hantera ditt NortFox ID"}', "{'me.sections.about':'Om NortFox ID'}", "{\"app.name\":`NortFox`,\"me.activity.sign-in.succeeded\":`Inloggning`}"])(
    "fails a first file that holds a text of Hantera NortFox ID, which loads with its pages: %s",
    (code) => {
      const dist = clean();
      dist.set("assets/routes-Mm9Nn0Oo.js", bytes(code));
      expect(problems(dist)).toEqual([]);
      dist.set("assets/index-Ab12Cd34.js", bytes(code));
      expect(problems(dist)).toEqual([
        "assets/index-Ab12Cd34.js holds a text of Hantera NortFox ID (a key that starts with me.): its catalogues load with the pages of /me (packages/i18n/src/me.ts), not with a file that index.html loads.",
      ]);
    },
  );

  it.each(['{"bankid-view.rfa1":"Starta BankID-appen."}', "{'bankid-view.extend':'Förläng tiden'}", "{\"app.name\":`NortFox`,\"bankid-view.time-out\":`Tiden för QR-koden har gått ut.`}"])(
    "fails a first file that holds a text of the BankID view, which loads with it: %s",
    (code) => {
      const dist = clean();
      dist.set("assets/bankid-view-Mm9Nn0Oo.js", bytes(code));
      expect(problems(dist)).toEqual([]);
      dist.set("assets/index-Ab12Cd34.js", bytes(code));
      expect(problems(dist)).toEqual([
        "assets/index-Ab12Cd34.js holds a text of the BankID view (a key that starts with bankid-view.): its catalogues load with that view (packages/i18n/src/bankid.ts), not with a file that index.html loads.",
      ]);
    },
  );

  it("lets a first file hold a name that only looks like such a key", () => {
    const dist = clean();
    dist.set("assets/index-Ab12Cd34.js", bytes('fetch("me");x="name.me.title";y={me:{page:1}};z=`me.`;'));
    expect(problems(dist)).toEqual([]);
    // The view's own file, whose name the first file knows, and the texts that the server sends to BankID's app.
    dist.set("assets/index-Ab12Cd34.js", bytes('import("./bankid-view-Mm9Nn0Oo.js");x={"bankid.app-text.login":`Logga in på NortFox`,"login.with-bankid":`Logga in med BankID`};'));
    expect(problems(dist)).toEqual([]);
  });

  it.each([
    "var a={getMe:{method:`GET`,path:`/v1/me`,status:200,permission:`signed-in`}};",
    'var a={startOidcLogin:{method:"GET",path:"/v1/auth/oidc/{provider}/start",status:303,permission:"none"}};',
    "const a = { getMe: { method: 'GET', path: '/v1/me', status: 200, permission: 'signed-in' } };",
    'var a={"getMe":{"method":"GET","path":"/v1/me","status":200,"permission":"signed-in"}};',
  ])("fails a first file that holds the client's operation map, which loads with the frame: %s", (code) => {
    const dist = clean();
    dist.set("assets/frame-Mm9Nn0Oo.js", bytes(code));
    expect(problems(dist)).toEqual([]);
    dist.set("assets/index-Ab12Cd34.js", bytes(code));
    expect(problems(dist)).toEqual([mapProblem("assets/index-Ab12Cd34.js")]);
  });

  it("fails a file that index.html preloads with the operation map in it", () => {
    const dist = clean();
    dist.set("index.html", bytes(HTML.replace("</head>", '<link rel="modulepreload" crossorigin href="/assets/menu-Mm9Nn0Oo.js"></head>')));
    dist.set("assets/menu-Mm9Nn0Oo.js", bytes("var a={getMe:{method:`GET`,path:`/v1/me`,status:200,permission:`signed-in`}};"));
    expect(problems(dist)).toEqual([mapProblem("assets/menu-Mm9Nn0Oo.js")]);
  });

  // The guard knows the map by the way that the generator writes an entry. An
  // entry written otherwise would pass it in silence.
  it("knows every entry of the operation map as the generator writes it", () => {
    const source = readFileSync(new URL("../../packages/client/src/operation-map.ts", import.meta.url), "utf8");
    const entries = [...source.matchAll(/^ {2}\w+: \{ .* \},$/gm)].map(([entry]) => entry);
    expect(entries.length).toBeGreaterThan(60);
    for (const entry of entries) {
      const dist = clean();
      dist.set("assets/index-Ab12Cd34.js", bytes(`x={${entry}}`));
      expect(problems(dist), entry).toEqual([mapProblem("assets/index-Ab12Cd34.js")]);
    }
  });

  it("lets a first file hold the client's redirects, its calls and an answer's status", () => {
    const dist = clean();
    const redirects = readFileSync(new URL("../../packages/client/src/redirects.ts", import.meta.url), "utf8");
    expect(redirects).toContain("startOidcLogin");
    for (const code of [
      redirects.replaceAll(/\/\/.*|\/\*.*\*\//g, ""),
      'getMe:e=>send({method:"GET",path:"/v1/me"},void 0,e)',
      "x={status:401,problem:e};y={status:r.status,permission:a};z={permission:`signed-in`,status:200}",
    ]) {
      dist.set("assets/index-Ab12Cd34.js", bytes(code));
      expect(problems(dist), code).toEqual([]);
    }
  });

  it("measures only what is there", () => {
    const dist = clean();
    dist.delete("assets/index-Ab12Cd34.js");
    expect(problems(dist)).toEqual([]);
    dist.delete("index.html");
    dist.set("assets/index-Ab12Cd34.js", bytes("x".repeat(5000)));
    expect(problems(dist)).toEqual([]);
  });

  it.each([
    ["with a slash at its end", (folder: string) => `${folder}/`],
    ["by a relative path that starts with ./", (folder: string) => `./${relative(process.cwd(), folder)}`],
  ])("reads a dist folder named %s", (_case, name) => {
    // Under the working directory, in a folder that git ignores, so the path
    // from it is relative on any machine. On Windows, path.relative gives the
    // absolute path when the temporary folder is on another drive.
    const cache = join(process.cwd(), "node_modules", ".cache");
    mkdirSync(cache, { recursive: true });
    const folder = mkdtempSync(join(cache, "nortfox-dist-"));
    try {
      mkdirSync(join(folder, "assets"));
      writeFileSync(join(folder, "index.html"), HTML);
      writeFileSync(join(folder, "assets", "index-Ab12Cd34.js"), "x");
      expect([...readDist(name(folder)).keys()].sort()).toEqual(["assets/index-Ab12Cd34.js", "index.html"]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it("reads a dist folder", () => {
    const folder = mkdtempSync(join(tmpdir(), "nortfox-dist-"));
    try {
      mkdirSync(join(folder, "assets"));
      writeFileSync(join(folder, "index.html"), HTML);
      writeFileSync(join(folder, "assets", "index-Ab12Cd34.js"), "x");
      expect([...readDist(folder).keys()].sort()).toEqual(["assets/index-Ab12Cd34.js", "index.html"]);
      expect(new TextDecoder().decode(readDist(folder).get("index.html"))).toBe(HTML);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

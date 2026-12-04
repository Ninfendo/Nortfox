// SPDX-License-Identifier: AGPL-3.0-only

// The brand logo files that an install adds (plan 2.14, D51, logo policy A):
// the repository holds none, so every SVG text here is made up. Each file
// must be an SVG document of at most 64 KB, with no script, no event
// attribute, no DOCTYPE or entity, and no reference outside the file. The
// check reads the text, with no XML parser, so it also refuses the spellings
// that an SVG or CSS reader decodes into one of those. The shapes that the
// brands' own files use pass: an XML declaration and a comment before the
// root, a <style> with class rules, xmlns:xlink, a foreignObject with an
// xhtml xmlns, data-* attributes that hold character references, and
// url(#id). A file that fails stops the start, with its path and the reason.

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LOGO_MAX_BYTES, brandLogosOf, logoProblem } from "./brand-logos.ts";

const SVG = 'xmlns="http://www.w3.org/2000/svg"';

/** A made-up logo: a square in a made-up colour. */
const PLAIN = `<svg ${SVG} viewBox="0 0 20 20"><rect width="20" height="20" fill="#3a6b5c"/></svg>`;

/** Made-up SVG text with the shapes of the brands' own files. */
const BRAND_SHAPES = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  "<!-- A made-up logo for the check's test. -->",
  `<svg ${SVG} xmlns:xlink="http://www.w3.org/1999/xlink" width="21" height="21" viewBox="0 0 21 21">`,
  "<defs>",
  '<linearGradient id="fade"><stop offset="0" stop-color="#2d5f8a"/><stop offset="1" stop-color="#8fb6d4"/></linearGradient>',
  '<clipPath id="cut"><rect width="21" height="21"/></clipPath>',
  "<style>.part { fill: #4a7d3b; } .edge { stroke: url(#fade); stroke-width: 1px; }</style>",
  "</defs>",
  '<g clip-path="url(#cut)" data-name="layer &#34;one&#34;" data-note=\'shape &#x22;two&#x22;\'>',
  '<rect class="part" x="1" y="1" width="9" height="9"/>',
  '<use xlink:href="#corner" href="#corner"/>',
  '<path id="corner" class="edge" d="M11 1h9v9h-9z" style="fill: url(\'#fade\')"/>',
  "</g>",
  '<foreignObject width="21" height="21"><div xmlns="http://www.w3.org/1999/xhtml" class="part"></div></foreignObject>',
  "</svg>",
].join("\n");

describe("logoProblem", () => {
  it("passes a made-up SVG, and made-up text with the shapes of the brands' own files", () => {
    expect(logoProblem(PLAIN)).toBeUndefined();
    expect(logoProblem(BRAND_SHAPES)).toBeUndefined();
    expect(logoProblem(`\n  ${PLAIN}\n`)).toBeUndefined();
    expect(logoProblem(`<svg ${SVG}/>`)).toBeUndefined();
  });

  const refused: readonly (readonly [string, string, string])[] = [
    ["a script", `<svg ${SVG}><script>alert(1)</script></svg>`, "it holds a script"],
    ["a script in capitals", `<svg ${SVG}><SCRIPT>alert(1)</SCRIPT></svg>`, "it holds a script"],
    ["a prefixed element name", '<svg xmlns="http://www.w3.org/2000/svg"><s:script xmlns:s="http://www.w3.org/2000/svg">alert(1)</s:script></svg>', "it holds an element with a prefixed name"],
    ["an event attribute", `<svg ${SVG} onload="alert(1)"><rect/></svg>`, "it holds an event attribute"],
    ["an event attribute in capitals", `<svg ${SVG}><rect ONCLICK="alert(1)"/></svg>`, "it holds an event attribute"],
    ["an href outside the file", `<svg ${SVG}><a href="https://example.org/x"><rect/></a></svg>`, "it refers to something outside the file"],
    ["an xlink:href outside the file", `<svg ${SVG}><use xlink:href="other.svg#x"/></svg>`, "it refers to something outside the file"],
    ["a src outside the file", `<svg ${SVG}><foreignObject><img xmlns="http://www.w3.org/1999/xhtml" src="https://example.org/x.png"/></foreignObject></svg>`, "it refers to something outside the file"],
    ["a data attribute outside the file", `<svg ${SVG}><foreignObject><object xmlns="http://www.w3.org/1999/xhtml" data="https://example.org/x"/></foreignObject></svg>`, "it refers to something outside the file"],
    ["an empty href", `<svg ${SVG}><use href=""/></svg>`, "it refers to something outside the file"],
    ["a url() outside the file", `<svg ${SVG}><rect fill="url(https://example.org/x)"/></svg>`, "it refers to something outside the file"],
    ["a quoted url() outside the file", `<svg ${SVG}><style>.a { fill: URL( "//example.org/x" ); }</style></svg>`, "it refers to something outside the file"],
    ["a CSS function that loads a file", `<svg ${SVG}><style>.a { cursor: image-set("https://example.org/x.png" 1x); }</style></svg>`, "it refers to something outside the file"],
    ["an @import", `<svg ${SVG}><style>@import "https://example.org/x.css";</style></svg>`, "it holds an @import"],
    ["a DOCTYPE", `<!DOCTYPE svg><svg ${SVG}/>`, "it holds a DOCTYPE or an entity"],
    ["an entity", `<!DOCTYPE svg [<!ENTITY x "y">]><svg ${SVG}>&x;</svg>`, "it holds a DOCTYPE or an entity"],
    ["a processing instruction after the declaration", `<?xml version="1.0"?><?xml-stylesheet href="https://example.org/x.css"?><svg ${SVG}/>`, "it holds a processing instruction"],
    ["no <svg> root", "<html><body></body></html>", "it is no SVG document: its root is not <svg>"],
    ["text before the root", `logo ${PLAIN}`, "it is no SVG document: its root is not <svg>"],
    ["a root whose name only starts with svg", `<svgx ${SVG}/>`, "it is no SVG document: its root is not <svg>"],
    ["an escape in a <style> element", `<svg ${SVG}><style>.a { fill: u\\72l(https://example.org/x); }</style></svg>`, "it holds a backslash, which CSS reads as an escape"],
    ["an escape in a style attribute", `<svg ${SVG}><rect style="fill: u\\72l(https://example.org/x)"/></svg>`, "it holds a backslash, which CSS reads as an escape"],
    ["an escape in a fill attribute", `<svg ${SVG}><rect fill="u\\72l(https://example.org/x)"/></svg>`, "it holds a backslash, which CSS reads as an escape"],
    ["an escaped @import", `<svg ${SVG}><style>@\\69mport "https://example.org/x.css";</style></svg>`, "it holds a backslash, which CSS reads as an escape"],
    ["a character reference in a style attribute", `<svg ${SVG}><rect style="fill: u&#114;l(https://example.org/x)"/></svg>`, "it holds a character reference outside a data-* attribute"],
    ["a character reference in a <style> element", `<svg ${SVG}><style>.a { fill: u&#x72;l(https://example.org/x); }</style></svg>`, "it holds a character reference outside a data-* attribute"],
    ["a comment that splits @import", `<svg ${SVG}><style>@imp<!---->ort "https://example.org/x.css";</style></svg>`, "it holds a comment or a CDATA section inside a <style> element"],
    ["a CDATA section that splits @import", `<svg ${SVG}><style>@imp<![CDATA[ort]]> "https://example.org/x.css";</style></svg>`, "it holds a comment or a CDATA section inside a <style> element"],
  ];

  it.each(refused)("refuses %s, with the reason", (_what, text, reason) => {
    expect(logoProblem(text)).toBe(reason);
  });

  it("refuses a file of more than 64 KB, and takes one of exactly 64 KB", () => {
    const filler = (bytes: number) => `<svg ${SVG}><desc>${"x".repeat(bytes - `<svg ${SVG}><desc></desc></svg>`.length)}</desc></svg>`;
    expect(LOGO_MAX_BYTES).toBe(65_536);
    expect(logoProblem(filler(LOGO_MAX_BYTES))).toBeUndefined();
    expect(logoProblem(filler(LOGO_MAX_BYTES + 1))).toBe("it is larger than 64 KB");
  });

  it("refuses bytes that are not UTF-8, and takes a byte order mark", () => {
    expect(logoProblem(new Uint8Array([0x3c, 0x73, 0x76, 0x67, 0xff, 0x3e]))).toBe("it is not text in UTF-8");
    expect(logoProblem(new TextEncoder().encode(PLAIN))).toBeUndefined();
    expect(logoProblem(new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(BRAND_SHAPES)]))).toBeUndefined();
  });
});

describe("brandLogosOf", () => {
  let folder = "";

  afterEach(() => {
    if (folder !== "") {
      rmSync(folder, { recursive: true, force: true });
      folder = "";
    }
  });

  /** A logo folder with these files. */
  function logos(files: Readonly<Record<string, string>>): string {
    folder = mkdtempSync(join(tmpdir(), "nortfox-logos-"));
    for (const [name, text] of Object.entries(files)) {
      writeFileSync(join(folder, name), text);
    }
    return folder;
  }

  it("gives no brand when the install names no logo folder", () => {
    expect(brandLogosOf({})).toEqual([]);
    expect(brandLogosOf({ NORTFOX_BRAND_LOGOS_DIR: "" })).toEqual([]);
  });

  it("gives the brands whose file the folder holds and passes, in the order BankID, Google, Microsoft, Apple, and reads no other file", () => {
    const dir = logos({ "apple.svg": PLAIN, "google.svg": BRAND_SHAPES, "bankid.svg": PLAIN, "other.svg": "<script/>", "README.txt": "x" });
    expect(brandLogosOf({ NORTFOX_BRAND_LOGOS_DIR: dir })).toEqual(["bankid", "google", "apple"]);
    expect(brandLogosOf({ NORTFOX_BRAND_LOGOS_DIR: logos({}) })).toEqual([]);
  });

  it("stops the start at a file that fails, with its path and the reason", () => {
    const dir = logos({ "google.svg": PLAIN, "microsoft.svg": `<svg ${SVG} onload="x()"/>` });
    expect(() => brandLogosOf({ NORTFOX_BRAND_LOGOS_DIR: dir })).toThrow(
      `The brand logo file ${join(dir, "microsoft.svg")} cannot be served: it holds an event attribute. A logo file is an SVG document of at most 64 KB, with no script, no event attribute, no DOCTYPE or entity, and no reference outside the file (deploy/README.md).`,
    );
  });

  it("stops the start when the folder is not there, or a logo's name is no file", () => {
    expect(() => brandLogosOf({ NORTFOX_BRAND_LOGOS_DIR: join(tmpdir(), "nortfox-no-such-folder-3b") })).toThrow(
      `NORTFOX_BRAND_LOGOS_DIR names ${join(tmpdir(), "nortfox-no-such-folder-3b")}, which is no folder. Set it to the folder of the install's brand logo files, or leave it unset.`,
    );
    const dir = logos({});
    mkdirSync(join(dir, "apple.svg"));
    expect(() => brandLogosOf({ NORTFOX_BRAND_LOGOS_DIR: dir })).toThrow(`The brand logo file ${join(dir, "apple.svg")} cannot be read.`);
  });
});
